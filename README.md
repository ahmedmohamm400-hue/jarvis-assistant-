# J.A.R.V.I.S. development build

This branch adds a responsive assistant dashboard while preserving the existing Groq-backed Netlify chat function.

## Included

- JARVIS personality in the server-side Groq system prompt.
- Device-local conversation context, saved memories, tasks and finance entries using browser localStorage.
- Browser speech recognition and speech synthesis where supported.
- Daily briefing generated from locally tracked tasks and finances.
- Calendar event export as an `.ics` file.
- Browser notifications for reminders while the site is open.
- Live local clock and date dashboard.
- Clearly marked setup states for live web search, weather, email, calendar sync and cross-device memory.

## Security and integration notes

No API credentials are placed in frontend code. The existing `GROQ_API_KEY` remains a Netlify environment variable. The ChatGPT-hosted Composio connections do not automatically grant this separately hosted website access. To enable Gmail, Google Calendar, live web search, weather and persistent cross-device memory, configure a server-side Composio/API integration and store its credentials in Netlify environment variables. Do not expose those credentials in `main.js`.

## Local data

Memories, tasks, reminders and finance entries are stored in the current browser profile. Clearing site data removes them. This is not encrypted cloud storage and does not synchronise between devices.
