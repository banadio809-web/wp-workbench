<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/a9f93d97-9650-4b5d-87fa-3ec753ac9076

## Run Locally

**Prerequisites:**  Node.js

## Reviewing scan findings

The Audit Workbench tracks the share of findings marked **False Positive**, **Confirmed**, or **Reported**, with a 90% resolution target and an unresolved-only review queue. For each finding, use the verification panel to re-run the local static scan, inspect entry points, trace its containing function across source files, or import an independent scanner report. Record control checks and evidence in triage notes before setting a final status. Verification actions are static/code-review workflows and do not probe live sites.


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
