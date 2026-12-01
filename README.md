# BolPrep – AI interview practice

Pick a role, enter your details, answer questions by typing or speaking, and get
per-answer feedback and a final report. Questions and scores come from an n8n
workflow (Google Sheet question bank + Gemini/Groq agent). Without a webhook
URL the app runs an offline demo that uses simple rules, not AI.

## Run (Docker)
    docker compose up --build        # open http://localhost:3000

The app starts with no `.env` and no keys. To connect the AI interviewer:
    cp .env.example .env             # set BOLPREP_WEBHOOK_URL
    docker compose up --build

Optional local n8n: `docker compose --profile n8n up --build`, open
http://localhost:5678, import `workflow/BolPrep_fixed.json`, add your Google
Sheets and Gemini/Groq credentials, then activate the workflow.

## Run without Docker
Open `frontend/index.html`, or `cd frontend && python3 -m http.server 3000`.
Edit `frontend/config.js` to set `WEBHOOK_URL`.

## Webhook contract (POST JSON)
Request: `{profile:{name,stream,target}, language, type, level, history:[{role,content}], answer}`
(first call: `answer:""`, `history:[]`).
Reply: `{score:{relevance,structure,depth,clarity}, better_answer, action:"probe|next|end", next_question, next_level, _fallback?}`

`type` values in `config.js` must match the `type` column of the sheet.
Replies with `_fallback:true` carry placeholder scores and are excluded from the report.

## Privacy
Audio is never recorded or stored by BolPrep. Browser speech recognition may send
audio to the browser vendor's service. Answers are sent as text to your webhook.
