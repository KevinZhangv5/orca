# Workspace symlinks in this fork

The explorer must show linked folders with the existing `FolderSymlink` icon before they are clicked, expand links whose targets live outside the project, and open their children. This applies to git worktrees, folder workspaces, and the host serving a remote workspace.

The original fix was `74d453b8d19`. The regression test that connected listing and activation was added in `e09b534813c`. Upstream `51fe6f3fbad` replaced persistent file grants, removed the old authorization callback, and added the explicit outside-project folder refusal. The newer listing path also tied directory classification to the Quick Open symlink preference, which defaults to false. The v1.4.245 merge retained the icon component but adopted these upstream access and classification rules.

Directory browsing opts in via `workspaceLinkRoot` on desktop. Runtime callers send `followWorkspaceSymlinks` and the server derives the root from its worktree selector. The path is checked against the existing authorization boundary first, and the supplied root must be a known project or workspace. The result is available through that workspace spelling only. On desktop, explicit opens of external children keep the alias and use the editor's existing user-file access. Ordinary reads and mutations retain canonical containment.

Directory classification shares the bounded metadata pass in `classifyFilesystemDirectoryEntries`. It follows targets to determine their kind independently of the recursive-search preference, and leaves broken or inaccessible links file-like. Classification grants no access. Document-resource, chat-image, and generated chat-visual scratch-folder reads retain strict canonical checks.

When merging, carry these behaviors into the replacement modules using the current file-access API. Keep the real-filesystem coverage in `local-file-access-resolution.test.ts` and `filesystem-symlink-directory-entries.test.ts`, the IPC cases in `filesystem-wsl-stopped-distro-reads.test.ts`, the paired runtime case in `files-workspace-link-editor.test.ts`, and the activation case in `useFileExplorerHandlers.test.ts`.
