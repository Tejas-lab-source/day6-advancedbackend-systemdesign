// Short, tagged log lines that are easy to read on a video.
// We never log names or emails of applicants.

export function log(topic: string, message: string): void {
  if (process.env.NODE_ENV === "test") return;
  const time = new Date().toISOString().slice(11, 23);
  console.log(`[REST] ${time} ${topic.padEnd(8)} ${message}`);
}
