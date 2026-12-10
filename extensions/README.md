# Canvas extensions for the GitHub Copilot app

## Install the OPC specification review canvas

1. Open a chat in the **GitHub Copilot app** and send this message:

   > Install this canvas extension in User scope: https://github.com/marcschier/marcschier/tree/main/extensions/opc-spec-review

2. Let Copilot install the extension and approve the install if prompted.
   **User** scope makes it available across your projects in the app. This
   installs the canvas, not the similarly named Copilot CLI plugin.
3. In a local project session for the specification repository, preferably an
   isolated worktree for the PR you are reviewing, send:

   > Open the OPC specification review canvas (`opc-spec-review`).

   To open a specific document, add its name, for example `WoT-Binding`.
   Use the canvas's **Specification** selector to switch documents.

Installation makes the canvas available; the specification checkout still
needs the Publisher and other prerequisites listed in the
[reviewer guide](opc-spec-review/README.md#open-the-review).
