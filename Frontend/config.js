// Runtime settings. In Docker, BOLPREP_WEBHOOK_URL and MAX_QUESTIONS from the
// environment are written into the two lines below when the container starts.
// Never put secret keys in this file: it is public in the browser.
window.BOLPREP_CONFIG = {
  WEBHOOK_URL: "",
  MAX_QUESTIONS: 8,
  REQUEST_TIMEOUT_MS: 60000,
  // `id` must match the "type" column in your Google Sheet question bank.
  TYPES: [
    { id: "UPSC", label: "UPSC Civil Services", desc: "Personality Test, DAF-based" },
    { id: "State PSC", label: "State PSC", desc: "State administrative services" },
    { id: "Banking", label: "Banking", desc: "PO, clerk and specialist roles" },
    { id: "MBA", label: "MBA Admission", desc: "B-school personal interview" },
    { id: "Job", label: "Job Interview", desc: "Campus and entry-level roles" }
  ]
};
