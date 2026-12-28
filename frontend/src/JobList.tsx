import type { Job, JobDetails } from "./api.ts";

type Props = {
  jobs: Job[];
  details: JobDetails | undefined;
  busy: boolean;
  onOpen: (jobId: number) => void;
  onApply: (jobId: number) => void;
  applyMessage: string;
};

const thousands = (dollars: number) => `$${Math.round(dollars / 1000)}k`;
const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

export function JobList({ jobs, details, busy, onOpen, onApply, applyMessage }: Props) {
  if (jobs.length === 0 && !busy) return <p className="card">No jobs match these filters.</p>;

  return (
    <ul className="jobs">
      {jobs.map((job) => (
        <li key={job.id} className={`card job ${details?.id === job.id ? "open" : ""}`}>
          <button className="job-summary" onClick={() => onOpen(job.id)} disabled={busy}>
            <span className="job-title">{job.title}</span>
            <span className="salary">
              {thousands(job.salaryMin)} – {thousands(job.salaryMax)}
            </span>
            <span className="muted">
              {job.company} · {job.location}
              {job.remote && " · Remote"}
            </span>
            <span className="muted right">
              #{job.id} · {day.format(new Date(job.postedAt))}
            </span>
          </button>
          {details?.id === job.id && (
            <div className="job-details">
              <p>{details.description}</p>
              <p className="tags">
                {job.skills.map((skill) => (
                  <span key={skill}>{skill}</span>
                ))}
              </p>
              <div className="apply">
                <button className="primary" onClick={() => onApply(job.id)} disabled={busy}>
                  Apply once
                </button>
                <span>
                  Applications in database: <strong>{details.applicationCount}</strong>
                </span>
                <span className="muted">{applyMessage}</span>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
