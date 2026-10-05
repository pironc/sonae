type Api = typeof import("../src/api");

let api: Api;
let fetchMock: jest.Mock;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function text(body: string, status: number): Response {
  return new Response(body, { status });
}

/** The parsed JSON body of the nth fetch call. */
function sentBody(n = 0): unknown {
  return JSON.parse((fetchMock.mock.calls[n][1] as RequestInit).body as string);
}

beforeEach(async () => {
  // api.ts keeps a module-level routes cache — load a fresh copy per test.
  jest.resetModules();
  api = await import("../src/api");
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

describe("error handling (throwForStatus)", () => {
  it("turns 429 into a friendly rate-limit message", async () => {
    fetchMock.mockResolvedValue(text("slow down", 429));
    await expect(api.planRoute([], "any", "any")).rejects.toThrow(/Too many requests/);
  });

  it("includes the action, status and body for other failures", async () => {
    fetchMock.mockResolvedValue(text("valhalla unreachable", 502));
    await expect(api.planRoute([], "any", "any")).rejects.toThrow(
      "Route planning failed (502): valhalla unreachable",
    );
  });
});

describe("request shapes", () => {
  it("planRoute posts snake_case preferences and forwards the abort signal", async () => {
    fetchMock.mockResolvedValue(json({ path: [] }));
    const controller = new AbortController();
    await api.planRoute([{ lat: 45.8, lon: 6.8 }], "dirt", "minimize", controller.signal);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/route/plan");
    expect(init.method).toBe("POST");
    expect(init.signal).toBe(controller.signal);
    expect(sentBody()).toEqual({
      waypoints: [{ lat: 45.8, lon: 6.8 }],
      surface_preference: "dirt",
      elevation_preference: "minimize",
    });
  });

  it("sendChatMessage sends [] for a missing path and a null approach by default", async () => {
    fetchMock.mockResolvedValue(json({}));
    await api.sendChatMessage(null, "2026-07-01", null, [{ role: "user", content: "Hi" }]);
    expect(sentBody()).toEqual({
      path: [],
      planned_start: "2026-07-01",
      planned_end: null,
      messages: [{ role: "user", content: "Hi" }],
      selected_approach_id: null,
    });
  });

  it("URL-encodes route hashes and share emails", async () => {
    fetchMock.mockImplementation(async () => json({}));
    await api.getSavedRoute("a/b?c");
    await api.unshareSavedRoute("h#1", "a+b@x.io");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/routes/a%2Fb%3Fc");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/routes/h%231/share?email=a%2Bb%40x.io");
    expect(fetchMock.mock.calls[1][1].method).toBe("DELETE");
  });

  it("sends session credentials on saved-route and auth calls", async () => {
    fetchMock.mockImplementation(async () => json({}));
    await api.getSavedRoute("x");
    await api.apiLogin("a@b.c", "pw");
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.credentials).toBe("include");
    }
  });
});

describe("auth errors", () => {
  it("apiMe resolves null on 401 (signed out)", async () => {
    fetchMock.mockResolvedValue(json({ detail: "not_authenticated" }, 401));
    await expect(api.apiMe()).resolves.toBeNull();
  });

  it("raises AuthError carrying the backend detail code and status", async () => {
    fetchMock.mockResolvedValue(json({ detail: "invalid_credentials" }, 400));
    const err = await api.apiLogin("a@b.c", "nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(api.AuthError);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ name: "AuthError", code: "invalid_credentials", status: 400 });
  });

  it("falls back to http_<status> for non-JSON bodies", async () => {
    fetchMock.mockResolvedValue(text("<html>Bad gateway</html>", 502));
    await expect(api.apiMe()).rejects.toMatchObject({ code: "http_502", status: 502 });
  });

  it("falls back to http_<status> when detail is not a string (FastAPI 422)", async () => {
    fetchMock.mockResolvedValue(json({ detail: [{ loc: ["body", "email"], msg: "bad" }] }, 422));
    await expect(api.apiRegister("x", "y")).rejects.toMatchObject({ code: "http_422" });
  });

  it("shareSavedRoute rejects with the machine-readable code as the message", async () => {
    fetchMock.mockResolvedValue(json({ detail: "user_not_found" }, 404));
    await expect(api.shareSavedRoute("h", "x@y.z")).rejects.toThrow("user_not_found");
  });
});

describe("saved routes cache", () => {
  const routesA = [{ hash: "a" }];
  const routesB = [{ hash: "b" }];
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("serves a prefetched list exactly once, then refetches", async () => {
    fetchMock.mockResolvedValueOnce(json(routesA)).mockResolvedValueOnce(json(routesB));
    api.prefetchSavedRoutes();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(api.listSavedRoutes()).resolves.toEqual(routesA);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(api.listSavedRoutes()).resolves.toEqual(routesB);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not prefetch again while a cached list is waiting", async () => {
    fetchMock.mockResolvedValue(json(routesA));
    api.prefetchSavedRoutes();
    await flush();
    api.prefetchSavedRoutes();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("swallows prefetch failures and lets the next list call fetch normally", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(json(routesB));
    api.prefetchSavedRoutes();
    await flush();
    await expect(api.listSavedRoutes()).resolves.toEqual(routesB);
  });

  it("saveRoute / deleteSavedRoute / updateSavedRoute invalidate the cache", async () => {
    for (const mutate of [
      () => api.saveRoute({} as Parameters<Api["saveRoute"]>[0]),
      () => api.deleteSavedRoute("a"),
      () => api.updateSavedRoute("a", { title: "x" }),
    ]) {
      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(json(routesA)) // prefetch
        .mockResolvedValueOnce(json({})) // mutation
        .mockResolvedValueOnce(json(routesB)); // list
      api.prefetchSavedRoutes();
      await flush();
      await mutate();
      await expect(api.listSavedRoutes()).resolves.toEqual(routesB);
    }
  });

  // Regression: a prefetch still in flight when the cache was invalidated
  // (e.g. user saves a route right after landing) used to write its stale
  // list into the cache afterwards, and the next listSavedRoutes() served it.
  test("does not serve a stale prefetch that resolved after invalidation", async () => {
    let resolvePrefetch!: (r: Response) => void;
    fetchMock
      .mockReturnValueOnce(new Promise<Response>((r) => (resolvePrefetch = r)))
      .mockResolvedValueOnce(json({})) // saveRoute
      .mockResolvedValueOnce(json(routesB)); // list
    api.prefetchSavedRoutes();
    await api.saveRoute({} as Parameters<Api["saveRoute"]>[0]);
    resolvePrefetch(json(routesA));
    await flush();
    await expect(api.listSavedRoutes()).resolves.toEqual(routesB);
  });

  it("reuses an in-flight prefetch instead of firing a duplicate request", async () => {
    let resolvePrefetch!: (r: Response) => void;
    fetchMock
      .mockReturnValueOnce(new Promise<Response>((r) => (resolvePrefetch = r)))
      .mockResolvedValueOnce(json(routesB));
    api.prefetchSavedRoutes();
    api.prefetchSavedRoutes();
    const listed = api.listSavedRoutes();
    resolvePrefetch(json(routesA));
    await expect(listed).resolves.toEqual(routesA);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Served once: the claimed prefetch must not also land in the cache.
    await flush();
    await expect(api.listSavedRoutes()).resolves.toEqual(routesB);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to a fresh request when the claimed prefetch fails", async () => {
    let rejectPrefetch!: (e: Error) => void;
    fetchMock
      .mockReturnValueOnce(new Promise<Response>((_, r) => (rejectPrefetch = r)))
      .mockResolvedValueOnce(json(routesB));
    api.prefetchSavedRoutes();
    const listed = api.listSavedRoutes();
    rejectPrefetch(new Error("offline"));
    await expect(listed).resolves.toEqual(routesB);
  });
});
