---
name: understand-dashboard
description: Launch the interactive web dashboard to visualize a codebase's knowledge graph
argument-hint: [project-path]
---

# /understand-dashboard

Start the Understand Anything dashboard to visualize the knowledge graph for the current project.

## Instructions

1. Determine the project directory:
   - If `$ARGUMENTS` contains a path, use that as the project directory
   - Otherwise, use the current working directory

2. Check that `.understand-anything/knowledge-graph.json` exists in the project directory. If not, tell the user:

   ```
   No knowledge graph found. Run /understand first to analyze this project.
   ```

3. Resolve the dashboard directory by running the setup script. It searches all known install locations and prints the dashboard directory as its final line. It does **not** install or build anything — dependencies are installed once by the repo setup script (`bun run setup:pi`):

   ```bash
   bash "$(dirname "$0")/scripts/setup-dashboard.sh"
   ```

   On success the last stdout line is `DASHBOARD_DIR=<path>` — use that path as `<dashboard-dir>` below. On failure the script exits non-zero and prints which install locations it checked; relay that to the user. If the build is missing, tell the user to run `bun run setup:pi`.

4. Start the Vite dev server pointing at the project's knowledge graph:

   ```bash
   cd <dashboard-dir> && GRAPH_DIR=<project-dir> npx vite --host 127.0.0.1
   ```

   Run this in the background so the user can continue working.

5. **Capture the access token URL from the server output.** The Vite server prints a line like:

   ```
   🔑  Dashboard URL: http://127.0.0.1:<PORT>?token=<TOKEN>
   ```

   Extract the full URL including the `?token=` parameter. The token is required to access the knowledge graph data — without it the dashboard will show an "Access Token Required" gate.

6. Report to the user, including the full tokenized URL:

   ```
   Dashboard started at http://127.0.0.1:<PORT>?token=<TOKEN>
   Viewing: <project-dir>/.understand-anything/knowledge-graph.json

   The dashboard is running in the background. Press Ctrl+C in the terminal to stop it.
   ```

   **Important:** Always include the `?token=` parameter in the URL you share. If you omit it, the user will be blocked by the token gate and have to manually find the token in the terminal output.

## Notes

- The dashboard auto-opens in the default browser via `--open`
- If port 5173 is already in use, Vite will pick the next available port
- The `GRAPH_DIR` environment variable tells the dashboard where to find the knowledge graph
