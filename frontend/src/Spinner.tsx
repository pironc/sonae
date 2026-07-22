/** Small inline loading spinner for buttons in a pending state. Inherits the
 *  button's text colour (via currentColor); styled by `.btn-spinner`. Pair it
 *  with a "…"-suffixed label inside a button's loading branch. */
export default function Spinner() {
  return <span className="btn-spinner" aria-hidden="true" />;
}
