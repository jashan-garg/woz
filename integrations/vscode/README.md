# Woz Projects for VS Code

Chat with GPT-6 Luna about the Woz project linked to your workspace folder. Ask development questions in **Chat**, or switch to **Review** for findings about the changes you share.

1. Install the VSIX using **Extensions: Install from VSIX…** and open the **Woz** activity bar.
2. In the Woz dashboard, open your project and select **VS Code** under **Project connections** to generate a code.
3. Choose **Connect project** in VS Code and paste the code. The sidebar shows your workspace folder and linked Woz project.
4. Open a source file and write a message. Woz includes the file shown above the composer when you send. Uncheck the filename to send without it. You can add a **Selection**, **File**, or **Git diff** to choose what to share. The Git diff covers staged and unstaged changes to tracked files in the selected folder. Attach new files individually.

**Search linked project files** finds relevant source excerpts and follows relative JavaScript and TypeScript imports. It searches the selected workspace folder and filters ignored untracked files, generated directories, and other workspace roots. Turn it off above the composer to share just your selected context.

Use **Fix** to propose changes to the existing project files used for the answer. Open each **Preview** to see the diff, then choose **Apply changes** to edit your workspace in VS Code. Save the changed files when ready. If a file changes after a proposal, generate an updated fix before applying it.

Use **Switch folder** in a multi-root workspace and **New chat** to start a fresh conversation. Each folder can link to one project. The extension uses VS Code Secret Storage for the connection credential. The dashboard lets you revoke a connection.

For a local Woz instance, set `woz.serverUrl` in VS Code user settings. The connection keeps the origin used during pairing.

## Build and check

Run these commands from this directory using Node.js 24.

```sh
npx --yes @vscode/vsce package --no-dependencies --out ../woz-projects.vsix
node --test test/*.cjs
```

To run the server integration test, set `WOZ_VSCODE_TEST_DATABASE_URL` to a disposable loopback Postgres database named `woz_vscode_test` and run `pnpm test` from the repository root.
