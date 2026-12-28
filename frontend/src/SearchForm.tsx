import type { FormEvent } from "react";

const CITIES = ["Amsterdam", "Bengaluru", "Berlin", "Chennai", "Delhi", "Hyderabad", "London", "Mumbai", "New York", "Pune", "Singapore", "Toronto"];

/** Turns the form into a query string and leaves the empty fields out. */
function toQueryString(form: HTMLFormElement): string {
  const query = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string" && value.trim()) query.set(name, value.trim());
  }
  return query.toString();
}

export function SearchForm({ busy, onSearch }: { busy: boolean; onSearch: (query: string) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch(toQueryString(event.currentTarget));
  }

  return (
    <form className="card search" onSubmit={submit}>
      <label className="wide">
        Text
        <input name="q" placeholder="backend engineer" maxLength={100} />
      </label>
      <label className="wide">
        Skills (all of them)
        <input name="skills" placeholder="node, kafka" maxLength={200} />
      </label>
      <label>
        Location
        <select name="location">
          <option value="">Anywhere</option>
          {CITIES.map((city) => (
            <option key={city}>{city}</option>
          ))}
        </select>
      </label>
      <label>
        Pays at least (USD)
        <input name="salaryMin" type="number" min={0} step={5000} placeholder="100000" />
      </label>
      <label>
        Sort by
        <select name="sort">
          <option value="-postedAt">Newest</option>
          <option value="-salaryMax">Highest salary</option>
          <option value="salaryMax">Lowest salary</option>
        </select>
      </label>
      <label className="checkbox">
        <input name="remote" type="checkbox" value="true" /> Remote only
      </label>
      <button className="primary" disabled={busy}>
        Search
      </button>
    </form>
  );
}
