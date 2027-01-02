# Research Helm User Guide

**Double-click [SetupOrRepair.cmd](SetupOrRepair.cmd) the first time you use Research Helm.** It opens the page and connects it to this workspace. For everyday use, open [helm.html](helm.html) directly or use a bookmark. Select a project, then click a node in the mind map or outline to review the question, findings, progress and supporting material.

Research Helm brings project progress together in a mind map and outline. Each project’s AI assistant submits research summaries and sources to nodes. You can follow links to the original material, take notes, confirm changes and start AI tasks.

Agents maintaining this project should read [AGENTS](AGENTS.md) first. For AI tasks from the page, see [Interaction Records and Task Handoff](interactions/README.md). The [English example](../example-project-en/project-memory/STATE.md) and [Chinese example](../example-project-zh/project-memory/STATE.md) have independent records. Use either one in either interface language. Each has a tour and a research example. Open Exploration 1 in the English project to see a saved reply. Exploration 2 has an unsent question.

| What do you want to do | Common entry points |
| --- | --- |
| Read and Search | [Switch Project](#switching-projects) · [Mind Map and Outline](#mind-map-and-outline) · [Search and Filter](#search-and-filters) · [Related Node](#related-nodes) · [Read Materials](#reading-materials-in-floating-windows) · [Map Shortcuts](#map-shortcuts) |
| Adjust display | [Personalization](#personalization) · [Node style](#node-styles) · [Detail width](#node-details-width) · [Focused branch](#focusing-on-a-branch) |
| Content organization | [Create project](#creating-a-project) · [Create node](#creating-an-independent-node) · [Move branch](#moving-branches) · [Copy and paste](#copying-and-pasting-nodes) · [Set tags](#work-markers) |
| Writing and Research | [Edit Node Details](#editing-node-details) · [Cite Materials](#citing-materials-in-text) · [Manage Related Files](#adding-and-managing-related-files) |
| Notes & AI | [Write Note](#writing-notes) · [Submit Task](#running-ai-tasks-from-a-node) · [View Answer](#viewing-notes-and-answers) · [Resume After Interruption](#resuming-and-deleting-tasks) |
| Verify and Restore | [Confirm Changes](#reviewing-content-changes-automatically) · [Edit History](#change-history) · [Trash](#removing-projects-deleting-nodes-and-restoring-items) |
| Workspace Maintenance | [Backup](#file-layout) · [Storage Management](#storage-management) · [Program Update](#checking-for-updates) |

## Opening Research Helm

- **Offline Reading**. Double-click [helm.html](helm.html) to view the last synchronized nodes and structure. To open local materials, the original file is required. To view private notes and task result records, a connection to the original directory is needed.
- **Edit and save.** If you opened the HTML file directly in Chrome or Edge, use **Connection Status** in the upper right to authorize the folder containing the page. You can edit and save with just the folder connection, even when the basic service is offline.
- **Local operations.** You can create a project, revert a research update or locate a linked file without installing or signing in to Codex. When you use one of these features, Research Helm reuses a running service or requests a local service on demand. If the browser asks to open the local program, allow it. Once connected, Research Helm continues the operation.
- **Run AI tasks.** Install and sign in to Codex on this computer. Setup tries to start the AI service. If it is offline, open **Connection Status** and click **Start Local Service**.

Hover over **Connection Status** for a quick check or click it to keep the panel open. The button stays accessible at the top of a dialog or, on narrow screens, in the Node Details drawer. Opening the panel preserves your draft and text selection. If you clicked to open the panel over a dialog or drawer, Esc or a click outside closes only the panel. You can use **Grant Access Again** for the same folder or **Start Local Service** without leaving your work. Finish the current operation before switching folders.

For everyday use, open the HTML file directly, even after restarting your computer. Research Helm checks service status when the page opens, refreshes or returns to the foreground, and every five seconds while visible. These checks do not launch a local program from a directly opened file. A page opened through setup can restart the basic service through its active folder connection. It stops trying automatically after three failed attempts. The directory service exits after 30 minutes without a web request.

If the browser blocks a launch or you dismiss the prompt, keep your draft open and retry the action. If you are waiting for confirmation of a change, check the result before trying again. If the folder disconnects, save or copy any unsaved text before refreshing. Run **SetupOrRepair.cmd** again if you moved the program folder or need to repair its launch registration.

### Using Dialogs

For most dialogs, click a blank area outside or press Esc to close the topmost one. While the [version panel](#checking-for-updates) is loading or checking for updates, click the version number to hide it. Clicking the blank area inside the box or dragging from inside to outside will not close the window. Unsaved drafts will be prompted; please wait for the write operation to complete during saving. Closing the change window does not confirm the changes.

An asterisk marks a required field. If a field is highlighted in red when you submit the form, fill it in to clear the warning. You can leave an unused new material entry entirely blank.

[Floating readers](#reading-materials-in-floating-windows) stay open when you click outside. Esc closes a reader only when it has focus.

When the popup is open, move the mouse over the node details exposed, and you can still use the scroll wheel or trackpad to scroll up and down for convenient reference when composing AI commands. Scrolling will not close the popup or remove input focus; when the mouse is within the popup, scrolling works as usual for navigating the popup content.

### Switching Projects

Select a project card on the home page to open its mind map. The project bar opens by default and shows the project tabs and description. Select a tab to switch projects. Click "All Projects" or the icon in the upper left corner to return to the home page.

When more canvas space is needed, click “Collapse project bar”. Click the project name in the top-left corner to expand it. After refresh, the project panel will automatically expand. Node selection, branch expansion status, filtering, zoom level, and canvas position are saved separately per project.

- Right-click a project tab or a home page card, or focus it and press Shift+F10 to open the menu. Choose **Rename**. Type over the selected name and press Enter or click outside to save. That click only saves the name. Press Esc to cancel. The tab, project list and root node share one [personal title](#editing-node-details). Changing it in any of these places updates the others. The research folder name, project ID, published title and AI conversation stay the same.
- If you moved or renamed a project folder in Windows, connect to the Research Helm directory. Right-click the project tab or its home card and choose **Locate Project Folder**. Allow the local program to open if Windows asks. It checks the registered location and the identity of the project's `project-memory` folder. Changing the files inside that folder does not change its identity.
- If Windows finds the original folder, check the old and new locations in the confirmation window. Otherwise select the **project folder** beside Research Helm, one level above `project-memory` for a standard project. For a project with nested records, select the same project root as before. If the original folder ID is unavailable, check the project carefully. Confirm only when the location is correct. Cancel to keep the current registration. Research Helm never moves your files.
- Finish any active tasks before changing the location. If verification fails, check the folder, permissions and original records, then try **Locate Project Folder** again. An interrupted change may need one attempt to recover before you retry. The saved map remains available offline. Use a connected page for verified local file actions. If you linked another project’s folder by hand, select it again in **Related Files** after the move. A file link can follow a verified original. If Research Helm cannot verify the file, select its current location before retrying the task. If both local identity records are missing, a project marker alone is insufficient. Restore the local records from a trusted backup or verify that the original state file matches the recorded source.

- Drag a project tab with a mouse or touchscreen to reorder it, or focus the tab and press Alt+← or Alt+→. The tab follows your pointer. Nearby tabs slide aside to show where it will land. Release it in a different position inside the bar to save. If saving fails, the tabs return to their previous order. Press Esc or drag the tab out of the project bar to cancel. On narrow screens, the bar scrolls automatically as you drag a tab near either edge. The order is saved with the Research Helm directory and is retained upon refresh or rebuild. Reordering tabs leaves the active project, home page card order and mind map layout unchanged.
- The color bar at the top of the project tab indicates work status: orange when TODO is present, blue when only WORKING is present, and no color when neither is present. Hover over a tab to see its full project name. Pending changes are shown separately.
- Click a node to view details, double-click to expand or collapse the subtree, or use the add/subtract buttons on the node edge.

### Moving Branches

Clear the search and tag filters first. Hold down a node to drag, and the entire branch will move together. Operable via mouse and touch screen. The project root is fixed and cannot be dragged into its own subtree.

| Drop location | Result |
| --- | --- |
| On an empty slot on the mind map card or along the direction of a branch | Set as a sub-node of the target, preview the connection pointing to the new position |
| gap between sibling cards in mind map | insert sibling at preview position |
| Middle of the outline line | Become a child node of this line |
| Top or bottom edge of an outline row | Insert a sibling at the preview position |
| Empty space away from nodes in the full map, or above or below the full outline | Move the branch to Uncategorized |

Drag the mind map back to its original position, press Esc, remove it from the canvas, or lose focus of the window to cancel a drag operation. The canvas will automatically scroll when you approach its edges. If the target branch was previously collapsed, it will remain collapsed after being moved in.

- **Move across projects**. After connecting to the Research Helm root directory and expanding the project panel, hold down a node in the project map and drag it to the target project tab at the top. After switching to the target project, continue holding and drag it to the target parent node, a blank space at the same level, or the unclassified area, then release. Verify the node name, source project, target project, and node count in the floating window. Only after clicking "Confirm Move" will the data be written to the file. Clicking "Cancel", pressing Esc, or simply releasing the mouse on the tab returns the node to the original project. The move transfers the entire branch's body content, notes, material references, work annotations, and tasks to the target project, while the original external files remain unchanged. You can undo or redo the move in the "Change History". If the move is interrupted, simply reconnect to the same directory to resume.
- After focusing on a node with the keyboard, use Alt+↑ or Alt+↓ to adjust the order among sibling nodes, Alt+→ to move into the previous sibling node, and Alt+← to elevate one level up. "Undo Move" and Ctrl+Z will undo the most recent structural change; Ctrl+Shift+Z allows redo. "Restore Initial Layout" restores the hierarchy and order as loaded when the page was opened or refreshed; this restoration can also be undone.
- When dragging a outline item, the background highlights the new parent node and its expanded branch. When reordering items under the same parent, only an insertion preview is displayed. Mind maps and outlines share the same hierarchy, order, and undo history.
- The hierarchy, sibling order, and project tab order formed by dragging are saved with the workspace. After refreshing, the saved layout can be restored, and affected nodes can be compared against the "Pending Confirmation" list. If another window has just updated the same location, re-read according to the page prompt before proceeding.

### Search and Filters

Press `/` to focus the search box. Open **Filter by Tag** and select one tag. Selecting another replaces it. Collapse the row to keep the filter active. Select the active tag again or choose **All** to remove just the tag filter and keep your search text. **Clear Filters** clears both.

- Search, tag filtering, and "Expand All" apply only to the current project. When focusing on a branch, the scope is further narrowed down to that branch. Cross-project associations will indicate "Switch Map"; clicking it will take you to the target project.
- Type a keyword to see matching nodes and snippets. Use **↓** or **Enter** in the search box to jump to the next match. Use **↑** or **Shift + Enter** to go back. You can also click the arrows beside the search box or in the floating details panel.
- The counter counts individual occurrences, including repeated words in the same note. Each jump selects the node, opens the relevant tab and record, and scrolls to the match in gold. Other matches stay purple. After the last match, the next jump returns to the first.
- Connect the directory to search **notes, AI tasks, answers, Additional Records and Activity Log entries**. You can still click a snippet in the node details to go directly to that section. For published summaries, tags and URLs, the full text opens in the results list. Clearing the search restores the original introduction. Search excludes deleted records, earlier task revisions, lists of files written by tasks and attachment contents.

### Reading Node Details

- **Overview**. Explains the meaning of the title, corresponding to the node descriptions on the mind map. Below follows the research directions, existing results, current progress, and next steps. Empty columns will be hidden; the research timeline is initially collapsed and will automatically expand when a search match is found. Click the + next to "My Notes" to add a note.
- **Materials**. Click an underlined name to [read text beside the map or enlarge an image](#reading-materials-in-floating-windows). Related Files lists each source’s number, name, path and available ways to open it; partial text can be expanded to show excerpts. The "AI Background Materials" section stores project rules, status, and handoff instructions, defaulting to collapsed state. Hovering over citation numbers in the main text displays the name and path; clicking them navigates to the corresponding entry. The same material shares one unique number within this node. When copying and continuing a reference, the citation correspondence is automatically included.
- **AI Tasks**. View **Pending**, **Interrupted** and **Completed** tasks for this node. Press **R** to open the task history and mark this node’s unread answers as read.
- When nodes have external resources, the details display "Reference Links"; clicking it opens in a new tab. The link name and address are also included in search and "Copy Handoff Notes". External web pages require internet connection, but local summaries can still be read offline.
- Process nodes can display flowcharts with roles and arrows before key points, first outlining steps and responsibilities, then explaining critical stages; process text also participates in search and continues with copy explanations.
- VS Code uses its [official local file link](https://code.visualstudio.com/docs/configure/command-line#_opening-vs-code-with-urls); you must have VS Code installed and registered with the `vscode:` protocol locally. If the browser asks whether to open Visual Studio Code, allow it. Paths are parsed according to the relative material links of the current HTML file, including Unicode characters and spaces. Web materials opened via HTTP can be viewed using a browser.
- Related files can also be opened using **File Explorer** to open the folder containing the file and select the file. On Windows, directly open HTML, connect to the Research Helm directory, and register the local startup entry. Allow opening when the browser prompts; AI services can remain disabled.

### Reading materials in floating windows

In **Node Details → Materials**, click an underlined text file name to open a read-only window. Click the highlighted name again to close it. An underlined image name opens the image viewer. In the full node editor, clicking a name edits its label.

**Read a newly linked file.** Save the link, then click the name in the same tab. You can keep the rest of your windows open. If the browser asks to open the local program, allow it for this copy of Research Helm. The reader works independently of the AI service.

**Try the English example.** Select **Research Project Template**. On its root node, open **Materials** and click **Research Helm README**. Move the window to one side and select a different node. The guide stays in view.

**Read while you work.** Drag the title bar to move the window. Drag an edge or corner to resize it, or double-click the title bar to maximize or restore it. Open a second file to compare the two side by side. Each window scrolls independently. Click inside a window to bring it forward. Readers stay above the map while you switch projects, edit a node, write a note or draft an AI task.

**Close a window.** Click **×**, or click inside the reader and press **Esc**. Press **Esc** again to close the next reader. If a picture is enlarged, the first press closes the picture. Click back in the map or editor to use its usual shortcuts.

**Read an updated file.** The reader loads the file when you open it. If someone edits the original, you can finish reading the current text. Select **File changed · Refresh** in the title bar when you are ready to reload just that file. The reader tries to keep your place.

**Pick up where you left off.** Reloading the same browser tab reopens the files and restores the window layout and reading positions. A new tab starts with no readers open. When you close a reader, the browser remembers its last non-maximized size for the next file you open in this workspace.

**Supported files.** Markdown displays headings, tables, formulas and local images. Relative links and images use the file’s own folder. Click an image to enlarge it. Remote images stay unloaded. Other text files keep their line breaks and indentation. For PDFs, use **Open in Browser**.

**View an image.** The viewer accepts linked local PNG, JPEG, WebP, SVG, GIF, AVIF, BMP and ICO files up to 32 MiB. For a larger image, select **Open in Browser** on its material card. A citation number takes you to the material. Click the file name to see the image. The same viewer opens from an inline image or thumbnail.

The whole image fits in the window at first. Roll the mouse wheel to zoom around the pointer, drag with the left button to pan and double-click to fit again. Click the background, select **Close** or press **Esc** to return.

**If a file will not open**

- If a file is temporarily unavailable, select **Retry** when it becomes available again. If a link was saved but preview permission is still pending, click the material name and retry authorization for the saved link.
- For a text file over 2 MiB or an unrecognized encoding, use **Open in VS Code**. The reader supports UTF-8, including files without a byte order mark. It also accepts UTF-16 and UTF-32 with a byte order mark and Chinese GB18030 text it can identify reliably.
- If the reader disconnects, select **Retry** and check for a browser prompt. If a saved link still needs permission, use **Retry** to review the path on this computer. Run **SetupOrRepair.cmd** on first use, after moving the program folder or to repair a broken launcher registration.
- If the project moved and Research Helm cannot verify the old path, select the current file or folder again in **Related Files**. Check its identity first. A different file can have the same name. For a binary file, open the original in an application that supports its format.
- If you see a private key warning, check the file locally. Keep credentials out of shared materials.

## Checking for Updates

The official source download and the full release package both support online updates. Back up the entire workspace before changing versions.

When a release repository is configured and an open page is connected to the local basic service, Research Helm checks for a new release in the background at most once every seven days. Tabs in this workspace share the check. An offline page without that connection makes no request. The check reads release information only. It does not send research data, start AI, download a package or install anything.

The top-left version label shows the major and minor numbers, such as `v1.0`. Hover over it to see the full version, such as `v1.0.12`. Click the label to open the version panel. It shows the full version and any available release notes, including formatted lists. Click the label again to hide the panel. A red dot indicates an available update, even when the short label stays the same. Hiding the panel leaves the reminder in place.

You can pan the map and drag nodes while the panel loads local update information or checks for updates. Once the panel is idle, clicking outside hides it. If you select **Check for Updates** and then hide the panel, the check continues. Click the version number again to see progress or the result. The result won’t reopen a hidden panel or move keyboard focus. Browser permission prompts and system windows are separate and may require a response.

Background failures stay silent. A manual check can show connection or access errors. To use the local launcher, connect the folder containing this page and run `SetupOrRepair.cmd` once.

The first release keeps the official examples for future comparisons. The version panel hides **What's New** if the build is marked as the first release or its full version is `1.0.0` (also written as `1.0` in older builds). Later patches can still show the short label `v1.0` and offer **What's New** even when no update is available. Select **What's New** to open the preview. The temporary tab opens the official example in your interface language. You can switch between the Chinese and English examples.

The read-only map and Node Details show the installed release’s example. Only the root is expanded at first. The map uses the node style applied to your projects. Saving a custom preset alone does not change the map. In title-only mode, compare changes from the tab, the top of the map or Node Details. Drag the background to pan, scroll with the wheel, or hold **Ctrl** or **Command** while scrolling to zoom. Select a node to read its latest details. Double-click a branch or use **+** and **−** to expand or collapse it. **Fit Map** fits the visible nodes. **Locate** centers the selected node at 100%. You can browse without rearranging nodes.

After an upgrade, the preview compares the official examples from your previous installation with those in the new release. Your local edits are excluded. Simply reordering nodes under the same parent does not trigger an alert. Select a yellow badge on the map or the notice in Node Details to compare a branch, including changes under collapsed nodes. Select the count on the tab or above the map to see all unread changes. Removed nodes appear only in the comparison. Choose **Locate Current Node** to reveal a node that still exists. Close the comparison to keep reading the current example.

**Mark as read** removes the change from the unread list for that example in this tab only. You can switch projects and come back. Close the tab with **×** to return to the project and node where you opened it. Reopening the tab or reloading the page resets its read marks. Your projects, local examples and confirmation history stay unchanged.

A fresh installation of a later release shows only the current examples. If the installed version lacks verified examples, selecting **Download Update** may also fetch the release package for that exact version. If the earlier examples cannot be verified, the upgrade can still proceed and the preview shows only the new examples. If the preview opens without verified official examples, it shows a notice. Viewing examples works offline.

Select **Download Update** to download and verify the package. During a download or installation, the panel stays open and blocks other actions on the page. Keep the page open until the operation finishes. After the download, choose **Later** to keep working. Reopen the version panel to install the verified package offline or check for a newer release. A replacement download must pass verification before Research Helm removes the previous package.

If you edited `src/style.css`, [preserve your custom colors and restore the original stylesheet](OVERVIEW_ASSISTANT.md#changing-the-color-scheme) before installing the update.

Before installation, save your edits, close other Research Helm pages, and wait for the task to complete. Click **Restart and Update**. Research Helm will check local packages and disk space, back up the old program and web interface, rebuild, and verify the web interface. If the local service for this workspace was previously running, Research Helm will first gracefully shut it down, then confirm the new service is ready upon installation. The current page will automatically refresh, and the computer will not restart.

If the node, edit, hierarchy, or confirmation records in the web page differ from those on disk, updates will stop. Keep the old web page and first verify the differences. When installation, reconstruction, or service startup fails, Research Helm will attempt to restore the original version. After an unexpected interruption, you can run "SetupOrRepair.cmd" or check for updates again to recover. Backups are saved locally at `local/program-backups/`. After a successful update, Research Helm keeps the backup of the version you just replaced and attempts to remove the downloaded package. If automatic recovery is not completed, click **View Recovery Instructions**, keep the backup and workspace, and avoid directly overwriting the directory.

## Personalization

On narrow screens the top bar keeps **TODO list**, **AI Tasks**, **Notes** and **Connection Status** visible. Open **More** for Change History, Trash, Storage and Personalization. On wider screens all entries are visible.

Click **Personalization** to expand or collapse its settings. On narrow screens they appear below the other entries in More. Navigate with Tab or the arrow keys. Press Enter or Space to activate an item, Esc to close one level, or click outside to close the menu.

- **语言 / Language** shows a check next to the current choice. Select **简体中文** or **English** to change the interface immediately. The current project and unsaved text stay in place. Project names, research text, notes and tasks remain in their original language.
- **Dark Mode** takes effect immediately. The switch is on when its thumb is on the right.
- **Node Style** opens the preview and settings. You can also right-click a blank area of the mind map.

All three preferences apply across projects. The latest choices persist after a refresh, reopening the page or running [SetupOrRepair.cmd](SetupOrRepair.cmd) again. Use the same browser profile. The browser stores the theme. Once connected, Research Helm also records the selected language in the local workspace. Applying a style or saving a custom preset requires permission to write to that folder. Keep new personalization preferences local and separate from research records. Do not share saved preferences with a distribution.

Before you choose a language, the launcher uses the current Windows display language. When you open the page directly without a language from the launcher, the page uses the browser’s preferred language. Chinese locales default to Simplified Chinese. Other locales default to English. Startup messages are always in English.

## Node Styles

Open **Personalization → Node Style**, or right-click a blank area of the mind map and select **Node Style**. First choose a preset, then drag the edges, corners, or the bottom slider of the template to adjust its size. When the preview doesn't fit, it will scale proportionally and display the scaling ratio.

| Preset | Width × Height (pixels) | Card Content |
| --- | --- | --- |
| Style 1 | 256 × 120 | Show the title, description, tags and counts |
| Style 2 | 130 × 80 | Hidden description, compact layout |
| Style 3 (default) | 200 × 80 | Hide the description and leave more space for the title |
| Style 4 | 164 × 60 | Center-align the title, retain the branch expand/collapse button |

Width adjustable from 120–640 pixels, height adjustable from 40–480 pixels. The slider on the left is suitable for fine-tuning; as you move to the right, the size changes accelerate. After focusing the slider, press the direction keys to adjust in pixel increments.

The first three styles allow checking "Show node descriptions". Clicking the dot on the width slider sets the width to 200 pixels. When the width is less than 200 or the height is less than 60, notes and AI entry shrink into icons. When the height is less than 60, descriptions are only displayed in detail view. In title mode, tags, counts, unread badges, width slider dot, and description toggle are hidden; records can still be viewed from detail, outline, or top entry.

When a card shows no description, a long title wraps across as many full lines as the title area can hold. If the title still doesn’t fit, the last visible line ends with an ellipsis. This leaves the saved title unchanged. Older browsers may keep the previous layout.

- **Save Custom Style** Save a set of dimensions and display settings; adding again will replace the previous custom style. Saving a preset does not alter the current mind map.
- **Apply to all nodes** Apply the preview to all mind map projects, including the root node. You can always revert to the original preset. Settings are saved in the current Research Helm directory's `interactions/personalization/node-style.json`. When saving for the first time, follow the prompts to connect the directory.
- Press Esc or click outside the box to close the window. Unapplied previews will not alter the mind map. Style adjustments preserve the main text, search, hierarchy, and saved records, and do not generate pending changes.

## Node Details Width

Drag the left edge of the node details to adjust its width; after releasing, the width is automatically saved. The regular view and "web full screen" view each remember their own width and restore it when switching projects, reopening details, or refreshing the page. Settings are saved in the current browser. You can also fine-tune the width using the left and right arrow keys when the edge has keyboard focus.

Press Esc or lose focus during dragging to cancel the current adjustment; if saving fails, restore the original width and prompt. When the window narrows, temporarily restrict it to the available range, then restore the previously saved width after enlarging the window.

## Mind Map and Outline

**Filter by Tag** is collapsed by default. The button shows the active tag. Expand the row and select **ⓘ** to open the [Tag Guide](#status-guide).

Switch between “mind map” and “outline” to the left of the search bar. The outline lists nodes at the same hierarchy and order, preserving current expansion state, search, and filtering. Click a node title to view details, double-click to expand or collapse sub-branches. The outline shows node tags, pending confirmation marks, notes, AI task counts, and unread alerts after each node. Right-click a node to open the original action menu.

The "Fit Map" in the bottom-right corner adjusts the expanded nodes to fit the canvas. "100%" restores the original scale, while "Locate" displays the selected node at 100%. Click "Full Page" or press Shift+Enter to fill the browser content area with the mind map. When in full screen, clicking a node reveals its details; clicking outside the panel collapses the details, and pressing Esc again exits full screen.

### Working with Large Projects

- **Expand All** will clear the current filter. When expanding displays 2,000 or more nodes, the webpage will prompt you before continuing. Canceling will preserve the search, filter, and expansion states. You may first [focus the current branch](#focusing-on-a-branch), expanding only that branch.
- The root counts as level 1. Creating, moving or pasting a branch counts all descendants, including collapsed ones. Research Helm warns at level 400 and blocks depths over 500. Choose a parent closer to the root if needed. You can still move a deep branch up or reorder it at the same level.
- **Web Synchronization under Auto-Connection** uses the size of the entire POST body, including the application header and the HTML file. When reaching 100 MiB, a first notification is issued for the same browser and webpage path; thereafter, the connection status can be viewed. It is recommended to place lengthy texts in research materials, keeping summaries and citations within nodes. Cleaning notes or task result records typically does not reduce webpage size.
- Stop this web page transfer when exceeding 128 MiB, and retain the original web page. If you are prompted that node records have been preserved, do not re-enter them. First, back up your workspace and verify the latest record to ensure it has been saved to disk. Then, you can run `.\runtime\python\python.exe -B -X utf8 build.py` in the Research Helm directory to rebuild the web page. Rebuilding does not lift the transfer limit. Alternatively, you can directly open the web page, manually connect to the directory, and use browser authorization for read and write access.

## Map Shortcuts

First, click a node or an empty area on the map, then use the arrow keys to navigate according to actual hierarchy and personal preference: **Vertical layout: ← parent node, → first child node, ↑↓ to move between sibling nodes; Horizontal layout: ↑ parent node, ↓ first child node, ←→ to move between sibling nodes.** When entering a child node, the current branch automatically expands; if no corresponding node exists, stay at the current position. The newly selected node automatically centers and maintains its zoom level; nodes outside the search and focus range will not be selected.

Press `]` to expand the current node or `[` to collapse it. The corresponding full-width bracket keys also work. Repeated presses keep the same state.

**R** opens [AI task history](#viewing-notes-and-answers) for the focused or selected node and marks its current unread answers as read. Expand the project group to see its conversations.

**Ctrl+C** copies the selected node and its text path. **Ctrl+V** pastes a single node as a child of the selection. **Ctrl+Shift+V** pastes the whole branch there. These shortcuts work in the map and outline. See [Copying and Pasting Nodes](#copying-and-pasting-nodes).

**Ctrl+↑ / ↓** zoom in or out on the mind map by 10% per action. **Shift+Enter** toggle full-screen web view. **Esc** first close the floating detail panel, then exit full-screen web view.

**Ctrl+Z** undoes the most recent structural change, including a paste, in a mind map or outline. **Ctrl+Shift+Z** redoes the previously undone structure adjustment. After making a new structure adjustment, the current project’s earlier structural changes are no longer available through the redo shortcut. When the cursor is in a text box, text editing undo and redo follows browser rules. "Change History" supports step-by-step undo and redo of saved operations. Records that cannot be restored will be explained in the window.

**Delete** Passes the current focused node to the existing Trash confirmation window; after confirmation, the node and its child nodes are moved to the Trash and can be restored. The root node of a project cannot be deleted. These map shortcuts are not triggered in input fields, detail editing, popups, or menus. Other modifier-key combinations retain their original functionality.

## Related Nodes

On the "Overview" tab in Node Details, find "Related Nodes" and click the title with ↗ to navigate. Entries marked "Switch Map" will switch to the target project. If the target is already in Trash, clicking it will open Trash; after restoring, you can view it. When no association exists, click the **Edit** button at the top of the details to see an empty field.

- **Add**. Click the **+** next to a column, or right-click the column and select **Add related node**. Search by name, path, or ID, verify the project and hierarchy, then click the target. Current nodes, already associated targets, and their reference entry points will not be duplicated.
- **Link to a Copied Node.** Choose **Copy** on the target, then right-click the node where you want the link. Choose [Link to a Copied Node](#copying-a-node-address) and select the target.
- **Remove**. Right-click the target entry and select **Unlink**. Only removes the link in the current direction. The target node, body, note, task, and material are all preserved.
- **Save**. Direct additions or deletions during reading will trigger a save. When editing or having unsaved drafts, the associated content will be saved together with the main text. On first save, follow the prompts to link to the directory. The saved state can be restored using the **Undo** button at the top of the details panel.

Adding an association from A to B does not automatically create a reverse link from B to A, nor does it alter the parent-child relationship. The two independent nodes still retain their own body, notes, and tasks.

To share content across branches, see [purple reference nodes](#reference-nodes-and-shared-content). To send someone the text path to this node, see [Copying a Node Address](#copying-a-node-address).

## Reference Nodes and Shared Content

Nodes with a purple "Reference" tag are entry points to the same content across different branches.

Click "Reference" to read in the current detail panel; only click "Locate Original Node" to navigate. Each branch expands and collapses independently; references serve as terminal entry points, do not copy the original node's subtree, and do not receive child nodes. References can be moved; moving a reference to Trash only hides this entry point, leaving the original node and other references intact. When the original node is in Trash, shared content remains accessible through other entry points; only after restoring the original node can you locate it.

Title, description, process, node tags, notes, and AI tasks share one record; edit from any entry, and all other entries sync in real time. Existing notes, tasks, and personal text modifications from previous entries remain readable and are preserved in the file; new content and text updates are written to the corresponding original node record. Previous notes and tasks are edited and saved directly at their original location, without being duplicated into multiple tasks.

Changes in the body are uniformly generated by the program into a diff of additions and deletions; confirmation is required only once from any entry point; changes in referenced positions or pointers require separate confirmation. Creating a reference or collapsing a branch does not trigger body confirmation and does not reset the existing confirmation baseline.

## Creating an Independent Node

Right-click on blank areas of the map to select **Refresh**, which directly reloads the local HTML. Before refreshing, save the current project, selected node, filters, zoom level, and canvas position. When directly modifying the project release summary outside of Research Helm, run the build first, then refresh the page. AI tasks submitted through Research Helm follow the automatic update process described below.

Right-click a blank area of the map and choose **New Node**. Enter a title and, optionally, a description. To start from an existing node or branch, choose [Paste](#copying-and-pasting-nodes) instead. The new node or branch has no parent. Confirming its changes leaves it visible as a standalone node. You can drag it under a node in this project or another project, or add children to it.

Right-click on a node and select **New Subbranch**, fill in the title and optional description, save it, and it will automatically become a sub-node of that node and expand to locate it. Supported for project root, regular nodes, and user-created nodes; reference entry points remain at leaf nodes. The new window directly displays which node it belongs to, eliminating the need to select a parent node again.

When entering via "SetupOrRepair.cmd", saving can be done directly. Only when opening an HTML file directly and the directory is not connected, must you use the desktop version of Chrome or Edge to select the **Research Helm root directory containing the current HTML** and grant authorization. New nodes are saved in `interactions/custom-nodes/<NODE_ID>.json`; after refreshing or regenerating the HTML, they are reloaded from the connected directory. You can edit titles and descriptions later, add notes and create AI tasks. Drafts are retained if authorization is canceled or writing fails, and you can continue filling in the form within the current browser session after closing the window.

Creation records for new nodes are saved in `interactions/custom-nodes/`; subsequent drag operations are stored in the workspace state. "Restore Initial Layout" restores the layout as it was when opened; the newly created node inherits its original assignment at creation time. To continue editing on another computer, carry the Research Helm directory and associated research materials, then connect to the new location via the web.

## Removing Projects, Deleting Nodes and Restoring Items

**Remove Project**. Right-click the top project tab, select **Remove Project**, verify the project name and directory name, then confirm. The project tab will be hidden, but nodes, notes, AI tasks, snapshots, and change history remain in Research Helm. The research folder stays in place, and `AGENTS.md`, `project-memory/`, and all personal files inside it are not moved, modified, or deleted. Removal and restoration are handled by the local launcher, without requiring AI invocation. If the launcher is not registered, run `SetupOrRepair.cmd` first.

**Restore project.** Click **Trash** at the top, then click **Restore Project** in "Research Projects" to reconnect the project. Research Helm checks the original folder and its registered record directory before restoring the project. If the folder has been moved, renamed, or replaced by a folder with the same name, move the original folder back to its original path first. Alternatively, you can undo or redo the removal operation in the "Change History".

**Old Trash**. If the old version has moved the research folder into `local/project-trash/`, a separate prompt will appear before restoration asking whether to return it to its original location. Restoration will stop if a folder with the same name already exists in the original location to prevent overwriting. Please retain these old-trash recovered files when making backups.

Right-click a node and select **Delete**, or select a node in the mind map and press **Delete**. A window will list the nodes included in this operation. After confirmation, the selected node and all its child nodes will be moved to the Trash; the project root node will be retained. Both newly created nodes and existing project nodes support this operation.

At the top, **Trash** lists deleted branches by project, allowing you to view contained nodes and click **Restore**. Original content, titles, notes, AI tasks, and research files are preserved; moving to Trash does not mean reverting tasks already handed to AI. Deletion and restoration do not alter the project's release summary nor confirm other structural changes.

Trash records are saved in `interactions/trash/<PROJECT_ID>.json`. Connect to the Research Helm folder the first time you move or restore a branch. Trash keeps the node number shown when the branch was deleted. Until you permanently delete a branch, you can restore it from **Trash** or **Change History** using the saved hierarchy. Restoring a branch changes only its position in the tree and its order among siblings. Restoring a parent also shows its existing descendants.

If moving or restoring a branch fails, check the message in the window. If another page has changed the records, refresh before trying again.

**Delete a branch permanently.** In **Trash**, select **Delete Permanently** beside the branch. This opens a [Storage preview](#storage-management). Select **Show Included Nodes** to check the list. Review the records marked **Clear** and the reasons for **Keep**. If the branch is eligible, check the box and select **Confirm Cleanup** yourself. You cannot undo this or restore the branch from Trash. Project roots and removed projects are protected.

## Creating a Project

Click the **＋** at the far right of the project bar at the top, enter the project name and optional description, then click "Create Project". Connect to the Research Helm directory before creating. After creation or a successful retry, open **Change History** to see earlier projects’ research updates, even offline.

You can also create a project using PowerShell in the Research Helm root directory, then refresh the page. The following commands use the built-in Python.

```powershell
.\runtime\python\python.exe -B -X utf8 .\tools\project_create.py "Example Study" --intro "Organize the research plan"
```

Using the [new project template](agents/project-template/AGENTS.md), the service creates `YYYYMMDD_ProjectName/` beside the Research Helm folder. The AGENTS file at the project root links to the state, discussion log and a copy of the navigation guide in `project-memory/`. Research Helm registers the project and creates its first base snapshot in `data/bases/<PROJECT_ID>/`. Keep research materials in the original project and submit progress through the research update process. These are files on disk. The service creates the project rules, state, discussion log and navigation guide in English. Your project name and introduction retain their original language.

Research Helm updates the project list, checks sources and regenerates the page during creation. The browser opens the new project automatically when you create it from the page. A new tab appears at the end and can be dragged to reorder; the "+" button itself does not participate in sorting. If writing fails, the page keeps the draft. Retrying the same request does not create a duplicate project. After the request is saved, you can close the popup; refreshing or reopening the webpage will continue to read the acknowledgment. Upon service restart, old instances that did not execute the request will be rejected; retries use the same project number.

Date uses Beijing Time; illegal characters in file names are replaced with underscores. When a directory with the same name and date already exists, prompt to modify the project name without overwriting or automatically appending a random number. Initialization does not overwrite existing directories. If file verification or normal writing fails, roll back the current registration and write operation, and the original project remains unchanged. A standalone HTML copy cannot initialize the original computer's research directory on a remote computer; a local service and corresponding working directory are required.

## Editing Node Details

Right-click a node in the mind map or outline, or focus it and press Shift+F10. Select **Rename** from the menu. Type over the selected title, then press Enter, press Ctrl+S or click outside to save. The outside click does not activate the item underneath. Press Esc to cancel. Finish composing text before confirming. Use 1–120 characters. If saving fails, correct the problem and press Enter again, or press Esc to discard the draft.

Renaming a reference edits the original node and updates all its references. The title is a personal edit. Use **Undo** in node details or **Change History** to reverse it. **Edit** still opens the full detail editor. Double-click a node to expand or collapse its branch.

The research direction, current progress, and next steps for a new node can be filled directly during editing. Use “Add Finding” and “Add History Entry” to add entries, which can include subheadings, body text, or both. Newly added entries appear as “Personal Records” and can be removed during editing. Empty fields are automatically hidden in read mode, and blank entries are not written to the file. Filling, adding, and removing entries can be saved or undone together with this edit.

At the top of the node details, you will find **Edit** and **Undo** options. You can also select **Edit** by right-clicking the node. Clicking Edit enters the in-place editing mode. Then, click the text you wish to modify, and it will transform into an editable text box at its original position. The title, description, research focus, result title and body, current progress, next step, journey, boundaries, process description, reference links, and the names and descriptions of related files can all be modified.

Research Helm tracks regular files stored locally on Windows by their file IDs. It stores each ID and the most recent path in `data/material-files.json`. The original file stays in the project. The first build registers existing materials. The local service registers local files added through the page, and subsequent builds register eligible files. After a [project folder change](#switching-projects), Research Helm will not register a replacement at the old path. Reselect a manually linked folder or a file whose identity cannot be verified. When the Research Helm folder is connected and the local service is available, “Open in Browser” and “Open in VS Code” check the file ID and locate the original file even if it has been moved or renamed on the same volume. “File Explorer” locates it directly through the local launcher. Offline, the page uses the saved paths. URLs still open directly. If a file has been deleted or moved to another volume, edit the path of the manually added source to link it again.

When editing the text, click the text you want to modify and place the cursor at the target position. Both the edit hint bar and the right-click menu of the text input box provide **Insert an Equation**, **Insert an Image** and **Add a Citation**.

You can also drag one local image onto any field that supports images while editing a node. The field activates as you drag over it. Move between fields until the insertion line is where you want it, then release. The image goes at that line and leaves any earlier text selection intact. Moving away without dropping inserts nothing.

### Citing Materials in Text

1. Click **Edit** at the top of the node details, place the cursor after the text where you want to indicate the source, and click **Add a Citation**. If a text segment is selected, the reference will be placed at the end of the selection.
2. Check one or more materials of this node in the popup, then click **Insert Citation**. Single selection displays as `[2]`; multiple selections are grouped into one, for example `[1, 3, 5]`. The numbering corresponds to entries in the "Materials" tab. When the same material is referenced multiple times within this node, the same number is reused.
3. Click a blank area outside Node Details or press Ctrl+S to save. When reading, click any number in the citation to jump to the “Materials” tab and highlight the corresponding entry.

When materials are missing, click **Add Material** (file or URL) or **Add Folder** in the same reference popup. Research Helm switches to the “Materials” tab, expands a new entry, and places the cursor in the path field. After filling in the path or selecting a file or folder, click **Back to Materials**. Previously selected materials are retained, allowing you to continue selecting new materials before clicking **Insert Citation**.

When modifying a citation, enter edit mode, click the citation number already present in the text. A popup will check the material currently used for this group of citations. For example, to change `[1, 2]` to `[1, 3]`, uncheck the second one and check the third one, then click **Update Citation**.

**To remove a citation**, place the cursor just after the group of numbers. Press Backspace once to select the group, then again to delete it. Move the cursor after the first press to cancel. Alternatively, click the numbers, clear all checkboxes and select **Remove This Citation**. Both methods remove only this occurrence. Materials and other citations remain intact.

### Adding and Managing Related Files

When you add files or folders from reading mode, only the new entries at the end of the list are editable. You can still read existing materials. **Save**, Ctrl+S or a click in a blank area outside Node Details saves just the additions. **Cancel** discards only those additions after confirmation. A separate node draft stays intact. If you already have the full node editor open, new entries belong to that edit.

**Reference local folder**. Right-click on the "Materials" tab’s list and select **Add Folder**, or select **Add Folder** in the "Add a Citation" popup window. Click **Choose Folder**, or paste the local path, one path per line. Supports quoted Windows paths and relative paths, for example `../Project/ExperimentalData`, calculated from the current HTML directory. Leave the title blank to use the folder name. Folders are listed alongside regular files and URLs in the same list, sharing continuous numbering. Select multiple items to insert a group of references at once; click any number to navigate to the corresponding entry.

Folders only provide **Open in File Explorer**, directly entering the directory. The system selects and opens only when Windows, local HTML, the current Research Helm directory is connected, and the local startup entry is registered. Allow opening when the browser prompts; AI services can remain disabled. When saving manually filled paths, verify the format; when opening, confirm the directory exists. When renaming, moving, or when the path points to a file, edit the manually entered path; project sources are updated within the research project. Selecting **Unlink Folder** from the context menu preserves the original directory and its contents.

Research Helm saves only directory paths and does not scan, copy, or modify directory contents. It does not track directories based on file identifiers. Adding or removing files within a directory will not trigger a source change alert.

On the **Materials** tab, right-click a regular entry or the blank space in the list, including the side margins and the space below the last entry. When the list is empty, right-click the blank area below the tabs. Choose **Add Material** for files and URLs or **Add Folder** for a folder. The node title, description, tab bar and background materials do not open this menu. To add files or URLs, use either method below.

- **Paste path or URL.** Paste a local file path or HTTP(S) address into the path bar. When pasting multiple lines, enter one per line. Relative paths are based on the directory where the Research Helm HTML file is located.
- **Choose Files.** In Windows, click **Choose Files** at the bottom of the entry and select one or more files in the system dialog.

Connect the workspace folder before saving edits. Each file gets its own entry. Leave a title blank to use the filename. If the file or folder picker fails, **Retry** reopens it for that entry. After switching entries or changing the draft, use **Choose Files** or **Choose Folder** on the intended entry. If saving fails, **Retry** retries the save. Excerpts from published sources follow the project’s publication record.

**Save and read.** Files selected in the system dialog are ready to preview once you save the link. For local paths you type or paste, review the new paths together in the confirmation window and select **Allow**. Cancelling leaves your draft open and the saved links unchanged. Once saved, click an underlined name to open the [reader](#reading-materials-in-floating-windows) in this tab.

**Change a link.** Edit the path of a manually added file and save. The previous reader closes. If a different file now occupies the original path, use **Choose Files** to select the replacement explicitly and save. Otherwise Research Helm keeps tracking the original file when it moves.

Right-click an entry and select **Unlink File**. In reading mode the change takes effect immediately. In edit mode it takes effect when you save the draft. The corresponding reader closes. The original file stays on disk. Other nodes keep their own links to the file. Use **Undo** to restore the association.

### Saving and Undoing Node Edits

To save, select **Edit** again, press Ctrl+S or click a blank area outside Node Details. That click saves without switching nodes or activating another control. A floating details pane collapses only after a successful save. Moving between fields, using a floating reader, opening a context menu or checking **Connection Status** leaves the draft open. Finish editing before pasting nodes. A connection is established automatically when you open the project with **SetupOrRepair.cmd**. Only changed content creates a new revision.

Esc closes the connection panel first if it is open. In the editor, Esc leaves the active text field. Press Esc again to exit editing. If you have unsaved changes, you can cancel the prompt to keep editing or confirm to discard them.

When you open the page locally and connect to the Research Helm root folder, Research Helm first saves node details and structure, project tab order, node tags, confirmations and Trash status in their respective local files. It then syncs them to `helm.html`. You can keep working during the sync. If the HTML update fails, your saved node files remain intact. Reconnect to the folder or rebuild the page to bring the HTML file up to date.

On save failure or cancellation of authorization, the details remain in edit mode with the draft preserved, and an error message is displayed at the top with recovery options. Select **Retry** to try saving or undoing again. Select **Reload Saved Content** to read the saved version. Research Helm asks before discarding any unsaved changes. **Discard Draft** abandons the draft. When not saved, closing or refreshing the page will prompt the user; drafts are recoverable within the current browser session. “Saved” confirms the node record was written. HTML synchronization can still be in progress. If another window has updated the same record, overwrite is rejected, and a prompt will appear before reloading, asking whether to abandon the current draft.

**Undo** returns the node’s personal edits to the version before the last save. It works one step at a time. If someone has saved a newer version, reload and check the changes before continuing. Never overwrite later work with an older undo operation. Records are saved with the file and can still be undone after a refresh. After the first edit is undone, the content reverts to the original project text; the "Undo" button is disabled if there is no prior version. Failure to undo does not alter the original file or the previous version. Unsaved drafts can be discarded using "Discard Draft." This differs from "Revert Change" in the Change Comparison section, which restores the project's published content to the version confirmed at the last checkpoint.

Personal editing is saved separately in `interactions/node-edits/`. Changes to shared entry nodes are applied from the original node. When opening a modified node, the saved content is displayed directly; drafts, conflicts, or save failures will still be prompted. To continue editing and undo changes, keep the original workspace.

When the project updates a field you have not edited, you see the updated content automatically. If it updates a field you have edited, Research Helm keeps your version and flags the conflict for review. In edit mode, expand that field to see the project version. Choose which version of the field to keep, then save. Research Helm compares each findings list or process as a whole. It does not guess how to match items after a split or reordering. Rebuilding preserves your edits and does not automatically write them back to `OVERVIEW.json`, the research state or confirmation records.

## Reviewing Content Changes Automatically

When content requires confirmation, the mind map toolbar displays a project confirmation entry. Clicking the "Pending Confirmation" badge on a node allows viewing of that branch individually. The left panel shows the base snapshot of the node, while the right panel displays the current content after merging research updates, personal edits, and structural adjustments. Even if multiple changes are made to the same node, they are listed only once.

Display two columns side by side with differing sections and text fragments. Add new content with green, and remove content with red strikethrough. Click "Locate Current Node" or open details when full context is needed. After restoring current content to the base version, corresponding differences disappear, but previously saved change history remains viewable.

**Verify the current content.** Check the right panel and click “Confirm Change” to write the adopted content of the node into the project's new snapshot and save the confirmation record to the Research Helm directory. If you accidentally confirm, you can find this confirmation in the “Change History” in the top-right corner and revert it.

**Undo research release changes.** For reversible research updates, the comparison window provides a "Revert Change" or "Revert Research Update" option. After connecting to the directory, the basic service attempts to restore the selected node's research content to the last confirmed version and rebuilds the page. Modifications imported via registration summary are also written back to the summary if necessary. The program saves a restore backup and checks whether any updates have been made after review. Personal edits can be undone one by one from the "Change History"; after restoring published content, individual differences can still be reviewed separately.

If the first comparison shows “No confirmed version yet”, the left pane is empty. Review the content on the right. You can confirm changes individually or, when the option is available, confirm a batch of changes for the current project. If you close and reopen the comparison, you can continue reviewing any changes you have not yet confirmed.

Research Helm saves confirmation records in `interactions/confirmations/` and each project’s snapshots and current version pointer in `data/bases/`. When switching browsers, connect to the same directory to continue using the saved versions. The scientific evidence level of nodes is maintained by research records.

After submitting and completing the build with research updates, connected web pages can be refreshed to load the current data. Upon receiving a task result record, open the corresponding node to verify the content, then decide whether to adopt it.

## Storage Management

On first use, double-click **SetupOrRepair.cmd**. Thereafter, simply open the HTML file, click **Storage** in the top bar to view usage on the current page. If the browser asks whether to open the local program, allow it. Automatically connected pages reuse the directory service; other pages connect to the storage service as needed, without starting AI or selecting a directory. If the connection times out, click **Storage** again. If the launcher registration needs repair, run **SetupOrRepair.cmd** in this folder.

1. **View usage.** The list displays the count, consumption, and percentage of notes, AI tasks, result records, modification records, Trash, and base snapshots. The estimated releasable amount includes only entire records that can be safely cleaned up, such as saved notes and other valuable content. Please check the filtering conditions first.
2. **Narrow the scope.** “Deleted” is selected by default. Select "All Categories" to filter across categories by status. After specifying a category, only statuses applicable to that category are listed; if a status is not applicable, it automatically reverts to "All Statuses". You can further narrow the scope by project, local date, and keyword. The start date is inclusive and the end date is exclusive. When filtering individual tasks, the date filter uses the most recent update across the original request, all versions of its result records and its claim history. Keyword searches also include earlier replies. Content without recorded dates will not match date filters.
3. **Preview first.** "Preview Cleanup" lists all candidates in this batch, estimated release amounts, lost recovery capacity, and reasons for skipping. You can review page by page, click "Back" to modify conditions, or cancel, press Esc, or click outside the box to exit. Check the review declaration and click "Confirm Cleanup" to proceed. Cleanup cannot be undone via the web interface; back up important data first [backup](#file-layout). The plan is valid for ten minutes. If data or dependencies change, you must re-preview.
4. **Ask the assistant to filter records.** For example, ask it to preview completed tasks containing “Data 1” in the English example. The assistant can use [storage commands](OVERVIEW_ASSISTANT.md#managing-local-storage) to show you the preview. If you request only a preview, it stops there. You can ask it to send the cleanup request to the browser. Only you can confirm cleanup on the page.

**Branch cleanup.** To preview several branches, select **Trash** as the category in **Storage**, narrow the filters and select **Preview Cleanup**. **All Categories** keeps branches in Trash, but confirmation still removes notes, tasks and changes listed separately under **Clear**.

Filters select whole Trash entries. Dates refer to when a branch entered Trash. Date, status and keyword filters do not narrow the records inside it. Permanently deleting a branch removes all its nodes, their personal edits and tags, notes exclusive to the branch, all versions of its AI tasks, receipts, claims and related history. This includes saved notes and pending or interrupted tasks. Check the image details before confirming.

Research Helm keeps the entire branch if its scope or ownership is unclear, if an outside reference or shared history depends on it, or if a task is queued, running, actively claimed or awaiting archival. Check the **Keep** reason. Branch cleanup preserves original research files, shared materials, Codex conversations, base snapshots and confirmation logs. Research Helm records the deleted node IDs so rebuilding the map cannot bring the branch back.

A storage connection alone cannot authorize branch deletion. Connect to this page’s folder with write access. If the connection changes or the service cannot list the branch in full, reconnect to the correct folder or an updated service and preview again. If the outcome is unclear, check the saved records before trying again. If cleanup was saved but page sync is unconfirmed, reconnect the folder to sync the page. Do not repeat cleanup.

**Cleaning individual records.** Permanently removing a note also removes its deletion history. You cannot clean up that history separately or use it to restore a note after cleanup. Tasks marked as pending, interrupted, already claimed, currently queued, or still having batch records, as well as those still used for verifying source modifications, are skipped. Removing an eligible task clears its original text, results for all revisions, claims and deletion history. Structure and details are only cleaned from earlier portions that do not affect the rest of the undo chain. Recent detail edits, confirmation logs, research submissions, and cross-project movement records are retained. Research Helm keeps the initial and current snapshots, rollback points and versions they depend on. It can remove intermediate snapshots only after verifying that it can reconstruct them. Project recovery entries are protected. Research project folders, old full packages, original materials and App conversations are preserved.

**Task images.** Removing an image from a request or deleting the task leaves its saved copies on disk. In the cleanup preview, check how many copies will be removed or kept and expand the image details. Only confirmed cleanup can remove a copy owned by a selected task, including an earlier import that the task no longer uses. Research Helm keeps originals, copies used by other records and any image whose ownership or contents it cannot verify. If the directory service cannot check images, reconnect with the updated service and preview again.

**How to calculate?** Use the total of five categories as the denominator. For independent files, count by byte; for shared files, estimate using compact UTF-8 JSON. Task deletion history is recorded in the change log. Edited copies count actual multiple contents but are counted as a single event. Confirm that undo and redo logs are merged into corresponding entries. Move logs are recorded as historical occupancy. Trash usage counts the entries themselves. A branch preview also includes the records selected with that branch. AI task usage includes verified copies owned by tasks. Other images, web pages, original project files, temporary run batches, browser caches and backups are excluded. The estimated space release is calculated as the net difference in file size before and after this batch of modifications, which may differ from the system's displayed available space change.

**Reminders and Alerts.** After connection, the system checks file usage for notes, tasks, result records, claims, and snapshots. When the total reaches 1,000 files or 50 MiB, a small dot appears in the interface. When modification history alone reaches 10,000 entries or estimates 50 MiB, a single alert is shown per browser and per web path. Only alerts are issued—no automatic cleanup. After write interruption, pause all other modifications and run **SetupOrRepair.cmd** to check recovery. If a conflict recovery prompt appears, retain `local/storage-transaction/` and the current records, verify before processing, and do not manually delete files.

## Change History

Open **Change History** in the top-right corner to review node edits, tag changes, deleted notes and tasks, research updates, confirmations, pastes and other structural changes across projects. Use the project filter to narrow the list. The most recent changes appear under **Last 24 hours**. Each valid modification is recorded once, and a single node may have multiple entries. The card lists the node title first, followed by the research project; time is displayed at the bottom. When the program can verify AI origin, an AI tag appears next to the modification type. Manual edits do not have this tag. Use the available "Undo" or "Redo" functions to handle corresponding actions; if a subsequent modification already exists, review the prompt and proceed accordingly.

Expand **Earlier Records** to see older changes. Check the node, project and timestamp on each card before undoing a change.

## Focusing on a Branch

Right-click a node and select **Focus on Branch**, so the map displays only that node and its subtree. Initially expand the node, preserve previously expanded child branches, and automatically adapt to the canvas; the actual ownership and order of nodes remain unchanged.

Top displays the current path; click on a parent node in the path to expand the view scope. When focused, search, tag filtering, "Expand All", and "Collapse All" apply only to the current branch; horizontal and vertical navigation and full-screen browser view remain available. Within the branch, you can still adjust hierarchy and order; the focus start point is fixed; to move outside the branch, first return to the original image.

Click **Back to Map** to restore the originally selected node, expansion state, filtering, layout orientation, zoom level, and canvas position before the first focus. Continuing to focus on lower-level nodes will not override this return view. Each project independently remembers its focus state and retains it after refresh; custom nodes must first load interaction records. Returning only restores the view; content and hierarchy adjustments saved during the focus period remain preserved.

"Collapse All" collapses the current branch to its root and its first-level sub-branches. Refreshing or reopening the project restores the focused and expanded states. When navigating to nodes outside the branch, exit focus and locate the target. When a focused node is deleted or no longer exists, return to a valid project view.

## Copying a Node Address

Right-click a map node, outline entry or project card and choose **Copy**. Research Helm remembers the entry in this tab and copies its current text path to the clipboard. The path starts at the project, even in a focused branch. It uses the displayed titles and hierarchy, including the selected entry for a reference and **Uncategorized** for a standalone node. Copying needs no folder connection. If automatic copying fails, press Ctrl+C on the selected text in **Copy Node Address**.

**Link to a Copied Node**

To add a one-way link from B to A, choose **Copy** on A. Right-click B, open **Link to a Copied Node** and select A. This adds A to B’s [Related Nodes](#related-nodes) without creating a copy. With the menu item focused, press → to open the list, ↑ or ↓ to select, Enter to add or ← to return.

The list shows successfully copied entries from this tab, most recent first, with their current paths. Copying an entry again moves it to the top. Entries in Trash are hidden. The same node and existing links, including equivalent references, are unavailable.

## Copying and Pasting Nodes

Choose **Copy** on the source, then open the destination in the same browser tab. You can switch projects. **Paste** uses the latest copied entry and its saved content at the time of pasting. It does not read text from the system clipboard. Connect the Research Helm folder when prompted.

- **As a child.** Right-click the destination node in the map or outline. Choose **Paste → Node** to copy just the source. Its name appears in parentheses after **Node**. If it has children, choose **Paste → Branch** to copy the entire branch. The count includes the source and descendants hidden by folding or filters. Entries in Trash are excluded. Reference nodes cannot accept children.
- **Without a parent.** Right-click a blank area of the map and choose **Paste → Node** (with the source name) or **Paste → Branch** (with the node count). The copy starts a standalone tree in the current project, even if another node is selected. A copied branch keeps its internal hierarchy. The outline background has no paste command.
- **With the keyboard.** Select the source and press Ctrl+C. Select the destination and press Ctrl+V for one node or Ctrl+Shift+V for the branch. Both paste shortcuts create children. Keep focus on the selected entry or its map or outline. Moving focus to another row with Tab alone does not select it. Finish editing or renaming first. Node shortcuts are inactive while text is selected or a menu or dialog is open.

**What comes with the copy.** New nodes have their own IDs. They keep saved details, notes, material links and node tags other than WORKING, TODO and OPEN. Check the destination project before pasting a branch that contains private notes. Eligible pending ordinary AI questions become new, unsent tasks that still refer to their saved attachments. Queued, running, claimed, answered and generated tasks are excluded. Copies inherit no answers, conversation settings, execution state or confirmation history. Pasting never starts AI.

**Links and references.** Related Node links within a copied branch point to the new nodes. Other links keep their original targets. If a reference and its original are copied together, the new reference shares the new original’s content. A reference copied without its original becomes an independent node with a link back to the original. Across projects, material links still point to the original files. Changing a copied manual file link leaves the original link intact.

**Undo and recovery.** Each paste is one entry in the destination project’s [Change History](#change-history). Undo removes the whole copy. Redo restores it as pasted, even if the source has since changed. Later edits, links or task activity can block undo or redo to protect those records. After an interruption, reconnect and check the destination before trying again.

## TODO List

The **TODO list** in the top-right corner aggregates all nodes explicitly marked as TODO by project. The entry displays the total count; clicking an item switches to the corresponding project and navigates to the node. The list shows the current title and hierarchy path, updating in real-time with changes to work tags, title, ownership, and Trash status. Self-created nodes are included, and shared content references are counted only once. Nodes in Trash are excluded; if the original node has been archived but the reference is still visible, navigation goes to the visible reference. An empty state is displayed when no TODOs exist. The list directly reads existing work tags and does not create separate TODO records.

<a id="work-markers"></a>

## Node Tags

Finish editing the node, then right-click it and choose **Set Tags**. You can also click a visible tag on the map, in the outline or in Node Details. An untagged node shows **Set Tags** in its details. References share their original node’s tags.

Choose **WORKING**, **TODO** or **OPEN** to replace the current work tags immediately. **Clear Work Status** removes all three. These shortcuts keep the other saved tags. To select several tags or clear individual ones, choose **More**, adjust **Work Status** and **Other Tags**, then select **Save Tags**. Closing without saving discards checkbox changes. On the map, **+N** opens the full selection.

The map, [TODO list](#todo-list), search and [filters](#search-and-filters) reflect saved tags immediately. In the project bar, TODO takes priority over WORKING. OPEN alone adds no color bar. Tags neither start nor stop AI tasks.

Manual edits and research updates use one set of tags for the whole node. Each finding keeps its own evidence status. Changing a node tag leaves those individual assessments intact. Manual changes are saved with other edits in `interactions/node-edits/`. Existing tags remain available until you change them. If another tab changed the node, close and reopen **Set Tags** to check the latest selection before trying again.

Review added and removed tags alongside other [changes to the node](#reviewing-content-changes-automatically). If a research update suggests different tags, the comparison shows both sets. Confirming keeps your manual selection. Use **Change History** to undo or redo a tag edit. If you already confirmed it, undo that confirmation first.

## Notes and AI Tasks

**Write and preview.** In a note or task, click the text area to edit Markdown source. With text in the draft, click outside the text area within the dialog or move focus to another setting to preview the formatting, equations, material citations and even unsaved images. Click the preview text to resume editing. Switching views neither saves nor sends anything. When closing an unsaved editor, check the prompt. If the draft was stored, reopen it in the same tab. If storage failed, keep the editor open and save before leaving.

Right-click the source or preview text for **Insert an Equation**, **Insert an Image** or **Add a Citation**. You can also drag one local image into the text or preview and release at the insertion line. The source and focus outline stay visible while the menu or file picker is open. Cancelling restores your selection. Save before closing if the browser warns that a large image cannot be kept in the draft.

The citation picker lists this node’s existing materials. To cite a new file, first [add it to the node](#adding-and-managing-related-files).

### Writing Notes

1. Open the "Overview" tab in Node Details, click the **+** to the right of "My Notes". Alternatively, right-click the node or a project card on the home page and select "Add Note".
2. Fill in the content, click “Save” or press Ctrl+S. If the button displays “Connect and Save”, select the Research Helm root directory where the current HTML file resides and authorize. After seeing “Saved locally”, you can close the window. Drafts will be retained if authorization is canceled, writing fails, or another window is detected as having been modified.
3. Click the summary to expand a note or the title row to collapse it. To remove it, right-click the note or expand it, select **Delete** and confirm. It disappears from the list and search results.
4. Open [Change History](#change-history), find **Delete Note** for the correct node and select **Undo** to restore the note with its images and citations. **Redo** deletes it again. If you edit the restored note or delete it again, older deletion entries become read-only.

### Adding an AI Task

Right-click a node and choose **AI Tasks → Add**. Open **Target Conversation** above your request. Without a saved choice, Research Helm selects the first available project conversation. A reference shares the original node’s choice. Saving a reusable choice sets the default for future tasks on this node in this local workspace, even in a different browser. Picking an option or cancelling a draft leaves the saved preference alone.

- **Node Conversation** stays with this node.
- **Project Conversation** is available throughout this project. Research Helm reuses a linked project conversation by its Codex ID. For an existing conversation with no known name, **Project Conversation 01** is a display label. It does not mean Codex has assigned that name. If your saved target is unavailable, choose another explicitly.
- **New Conversation (Once)** appears on its own row below both groups. Each task starts a fresh conversation with the current node details and material index, without earlier discussion. The node default stays unchanged.

With the AI service connected, **Target Conversation** can show **Running**, **Queued** or **Conversation in use** in parentheses after a reusable conversation’s name. Several labels can appear together. They reflect tasks reported by this workspace. Only a confirmed wait for that conversation adds the red **Conversation in use** label. If there is no label, the conversation may still be in use elsewhere.

Select **+** beside **Node Conversation** or **Project Conversation**. Accept the suggested name or enter your own (1–120 characters). Press Enter or click outside the field to confirm a new name. Esc cancels. Opening **Connection Status** leaves the name field open. With a compatible AI service connected, confirming creates an empty conversation in Codex without sending a task. Research Helm checks that it can reopen the same conversation with that name. If creation is uncertain, check Codex before retrying with the same name.

If a verification warning includes an underlined **service** link, click it to open **Connection Status**. Check the connection and the conversation in Codex. If the name field reopens after a failure, click outside it or press Esc to dismiss it without retrying. Press Enter in the field only when you want to retry.

With a writable workspace and no AI connection, the same action saves a **Pending creation** target locally. You can rename it, remove it or save several tasks for it. Reconnecting leaves those tasks pending. The first explicit run creates a single conversation with the latest name. Subsequent tasks reuse it. If the service has already started creating it, retry the original task to verify the result before making further changes. With no model list available, use the global settings or retain the choices already saved on the task.

Right-click a conversation or select **…** to rename or remove it. Manually named conversations can share a name. Hover over a choice to check its ID. **Remove** unlinks the conversation and keeps the Codex chat, tasks and answers. For pending tasks with removed or retired branch targets, open **Edit** and select a new target.

**Project conversation names.** With a project title, the first suggested name looks like `Project Conversation 01__Project Name` or `项目对话01__项目名`. Further suggestions use the first available number in the project. Accept a suggestion without editing it to keep it in sync with the project title. Automatic names follow saved title changes, including undo and redo. If you enter a name manually when creating a conversation, it stays fixed even if it matches the suggestion. Renaming an existing conversation in Research Helm or Codex also stops it from following the project title. Confirming the existing name without changing it keeps the current setting.

For a **Pending creation** conversation with an automatic name, the first run uses the original naming language and the latest project title. A linked conversation keeps its last verified name while offline. Research Helm checks again on reconnection. If the conversation is busy or the name conflicts, the change may have to wait. If a name conflict blocks creation, change the suggested name or select the intended conversation yourself. Research Helm never switches targets by name.

With the service connected and the linked conversation idle, Research Helm sends a rename to Codex and checks the saved name. Renaming an unused project slot creates the named conversation. While connected, the picker checks for name changes in Codex when you open it and about once a minute while it remains open and visible. It can show only names the service returns for the linked IDs. A busy conversation or missing name can delay an update.

Each group lists pinned conversations first, in the order you pinned them. The remaining conversations follow in order of their most recently created task that has not been deleted, newest first. Even saving a task without sending it counts. Project conversations use activity across the project. The order stays fixed while the list is open, so updates from another page appear in order when you reopen it. Each group initially shows up to five rows, including the selected conversation. Use **Show all** to see the rest.

Hover over a row or focus it with the keyboard to reveal its outline pin. Select it to pin the conversation at the top of its own group. Select the solid pin to unpin it. Right-click a row or use **…** on a touchscreen for the same **Pin** and **Unpin** actions. A pinned project conversation appears throughout its project, and a pinned node conversation stays on its node. The picker and **Node Details → AI Tasks** share these pins. You can also click the pin beside a conversation heading in Node Details or right-click the heading. If you unpin a conversation and pin it again, it follows the other pinned conversations in its group. Pinning leaves task selection, saved defaults, unread counts and Codex preferences unchanged.

Enter the request, then choose the model and reasoning effort below it. Both choices are saved with this task. **Use Global Default** looks up the setting when the task runs. If the inherited effort is incompatible with a model you explicitly selected, its default applies. Changing another task leaves this one unchanged. Private notes stay out of task submissions.

**Send an image or cite a file.** To send the image itself, use **Insert an Image** or drag it into the task. Research Helm saves a copy with the task. PNG and JPEG keep their format. Other supported images become single-frame PNGs. The AI receives the Markdown source with the image markers and each attached image once, in order of first use. **Add a Citation** supplies a link, even for an image. Typing a path does not attach a file. Automatic node refinement adds no images on its own.

Research Helm adds instructions in English to tasks and copied handoffs in both interface languages. It keeps your request, node text, file names and paths in their original language. You can ask for a reply in any language. Otherwise, the AI is instructed to follow the language of each question, even within a batch. When you use **Refine Node Details**, it follows your added instructions or, if you add none, the original node's language. Existing documents keep their language unless you ask for a change.

| Operation | What happens |
| --- | --- |
| Save or Ctrl+S in the regular task editor | Save this task and keep editing it. **Saved. Not sent yet.** confirms that a new task is still pending. |
| Save and Send | Save and submit this task, then start a fresh draft once the queue accepts it. |
| Send on a pending task | Submit just the saved version of that task, with its saved settings and attachments. Unsaved drafts are not sent. |
| Right-click a node → AI Tasks → Send All | Submit eligible pending tasks on this node with their individual targets and settings. This skips queued or claimed tasks, **Interrupted**, refinement requests and tasks on descendants. |

**If an image cannot be sent.** A missing, changed or damaged image leaves its task pending. Edit the task, reinsert the image and submit again. Use a model that supports images. If the AI service is too old, let active tasks finish before restarting the updated service. Research Helm never silently sends the text alone.

For a batch, review any image warnings before the tasks enter the queue. Cancel to fix the tasks or choose **Skip and Send the Rest** if other tasks are ready. The service checks again before each send. If a check fails at that point, a notice appears at the lower right and the task stays pending for manual retry. Other eligible tasks can continue.

**Send several tasks in a row.** Once the queue accepts an ordinary task, the editor stays open, clears the text and puts the cursor in the new draft. The progress link opens **AI Tasks**. You can type the next request immediately, even while the previous one is running. Each new task starts at revision 1 with a separate ID. The model, effort and reusable conversation stay selected. After **New Conversation (Once)** the editor returns to the node’s saved default. For a task under **Pending** or **Interrupted**, use **Edit** when available. Completed requests are read-only.

**Check the result before retrying.** If saving failed, keep the draft open and correct the problem. If the task was saved but not sent, check the target and retry in the same editor. An unchanged retry uses the saved ID and revision. If submission is unconfirmed, reconnect the folder and retry in that editor. Research Helm checks the original submission first. If it went through, later edits stay in a new, unsent draft. If the target is unavailable, check **AI Tasks** before making another attempt. A task marked **Conversation in use** is already queued.

Tasks saved before target selection was available keep their original project conversation. They appear under **Other Conversations**, even if that conversation is still linked. If its original link is gone, Research Helm will not silently send the task to another conversation.

For a single task that has moved outside its project conversation’s scope, choose a new target. During **AI Tasks → Send All**, eligible tasks with valid targets can already be queued when a move conflict appears. **Cancel** leaves the conflicting tasks pending. Tasks already in the queue continue as scheduled. If a batch reports an error, check each task in **AI Tasks** before sending anything again. **Create Node Conversation and Send** redirects only the conflicting tasks to one new conversation on this node. A node conversation follows its node. An unavailable, busy or removed conversation never authorizes a replacement.

**Choosing a model for refinement.** If **Refine Node Details** or **AI Web Assistant** reports that the service is offline, select the underlined **local AI service** link to open **Connection Status**. Reconnect, reopen the menu and check the settings before starting. In **Refine Node Details**, open **Model** below **Start Refinement**. The first choice is **Use Global Settings**. The list shows models available from the connected AI service. Scroll within the list to see more. Press Enter to open the list or select a model, or Esc to close the list without changing the selection. Choosing a model updates the reasoning levels below it.

This browser remembers the model for this workspace, page and refinement menu. Choose **Use Global Settings** in the model list to clear the model choice. Each model keeps its own effort preference. If the global effort is unavailable for the model you chose, the global option uses that model’s default effort. If a saved model or effort becomes unavailable, select an available option before starting.

**Choosing reasoning effort for refinement.** The current level appears in parentheses under **Use Global Settings**. Choose a level to remember it for this model, workspace, page and action in this browser. Select **Use Global Settings** again to clear it.

Changing a refinement setting leaves the menu open. Choose **Start Refinement** to submit. If the available choices change, reopen the menu and check before starting. Use Up and Down to move, Enter to select, Left to return one level and Esc to close the menu.

### Viewing Notes and Answers

- **Read a note or request.** A collapsed record shows a short summary and the first local image, with a count for multiple images. Click the thumbnail to enlarge it or the summary to expand the rendered Markdown. This also works in the top lists.
- **View records for a node.** Select the Notes or AI count on the node. The AI count includes all unfinished tasks, even those queued, running or interrupted. Hover over the count to see this total under **Pending** and the number of completed tasks under **Completed**. To see past requests and replies, select the node and press R, or right-click it and choose **AI Tasks → Task History**. In title-only mode, use Node Details, the outline or the top bar instead of the hidden counts.
- **Find a task in Node Details.** Follow the scope, conversation and status. The project group starts collapsed and lists every available project conversation, including pending ones. A zero means this node has no tasks there. Counts, tasks, answers and unread markers cover only this node. **Task updated. Awaiting handoff.** means an active claim applies to an earlier revision. Check that work before handing off the current revision. Conversations with tasks start expanded, with **Completed** open and **Pending** and **Interrupted** folded. Pins and recent tasks determine conversation order as in the picker. Replies, edits and renaming leave it unchanged. Deleting or restoring a task can change the order.

- **Other Conversations** holds older tasks without a saved target, retired branch conversations, one-time tasks and records without a current link. Look under **Unlinked Tasks** when no conversation can be shown. The top **AI Tasks** panel still groups tasks directly by status.
- **View new answers.** A task can appear under **Completed** before its final answer arrives. Each **Completed** list shows the most recent completions first, based on the receipt for the current version of each task. The red count appears only after the current revision has a saved answer. Opening an earlier completion receipt leaves the later answer unread. Select the red count to reveal and highlight the unread tasks and mark those answers as read. The individual answers stay folded. **R** and **AI Tasks → Task History** mark the node’s unread answers as read. Opening one answer marks only that answer. A page refresh that restores an open task leaves new replies unread. Read status is local to this browser.
- **Go to a record.** **View Tasks for This Node** opens the task list, even if the AI service has disconnected. To find a specific task, right-click its card and choose **Open in Node** when available. You can also follow a search hit or use **Open in Node** on a note. Research Helm expands the path to the matching record, even inside a collapsed conversation. The purple frame remains until clicked outside the box. The top section displays the full save time, while the node details show the time down to the minute.
- **Go back to the conversation**. When a session link is available, the **Open in Codex** link will appear between questions and answers. You can directly return to the original conversation without scrolling to the end of a long response.

Notes are saved in `data/notes/` and requests in `interactions/requests/`. Saving either record writes its newly inserted images under `data/images/<project-id>/`. Claims and results for each revision are stored in `interactions/claims/` and `interactions/results/`.

If browser permissions expire, open **Connection Status** and click **Grant Access Again** for the remembered folder. A copy of the HTML file alone shows the last synchronized nodes. To view notes and task results, connect to the original directory.

For a handoff, have the next executor read [Interaction Records and Task Handoff](interactions/README.md). An active claim can be taken over only after the previous executor has stopped and you explicitly request the takeover.

## Starting the AI Web Assistant

Connect the AI service in **Connection Status**. Right-click a blank area of a project map and choose **AI Web Assistant → Start Web Assistant**. Before starting, you can choose a model from the scrolling list and select a reasoning level that it supports. Only **Start Web Assistant** creates a conversation.

Both choices initially use **Use Global Settings**. This browser remembers the assistant model for the current workspace and page, with a separate reasoning effort for each model. These preferences are independent of **Refine Node Details** and saved task settings. Choose **Use Global Settings** in either control to clear just that override. If the chosen model cannot use the global effort, the inherited option shows its own default when available. If a saved assistant model or effort is unavailable, choose an available option before starting. If the AI service predates assistant model selection, use the global model or update and restart the AI service to choose another.

Each launch creates a separate Codex conversation using the selected model and effort with the global approval setting. The assistant receives the [local assistant guide](OVERVIEW_ASSISTANT.md), confirms readiness and waits for your question. Research Helm sends no node content, notes or task records with this introduction. Project and editing conversations stay connected.

Once the assistant is ready, Research Helm names the conversation `Helm AI Web Assistant · YYYY-MM-DD` using your computer’s local date at launch. Conversations started on the same day can share a name.

Once the first turn finishes and the service releases that conversation, the initiating page tries to open it in Codex once. Your browser may ask for permission. If you need to open the same conversation manually, choose **Open in Codex** beside the map controls or above the list of projects. After a reload or an uncertain submission, the page can check the existing request without starting another conversation or opening the app automatically. If the assistant stops unexpectedly or the service cannot confirm a clean handoff, Research Helm shows an error and offers no link. Check Codex before starting again. Research Helm will not resend the request automatically.

**Organize existing research.** Open the project map, connect the workspace folder and finish any edits. Tell the assistant in Codex which materials to use and where to put the results. For example, “Under Methods, create a branch for each experiment with Setup and Results below it. Link the same protocol PDF to each Setup node.” You can also ask it to update specific fields on existing nodes without moving them.

**Preview linked files.** The originals stay in place. Saving a path does not grant preview access. Ask the assistant to request access for the batch. If prompted, select **Connect Local Material Service**. Check the files listed on your computer, especially if only their paths were saved. Choose **Allow Preview** for the whole list or **Cancel** to keep the links without granting access.

Each batch has one entry in **Change History**. You can undo or redo it as a unit. If a reply is interrupted, ask the assistant to check the original batch before retrying. Reusing the same batch ID, contents and destination prevents duplicate nodes or edits.

You can ask the assistant to [copy a node or branch](#copying-and-pasting-nodes). Name the source and specify a parent for the copy or a project for a standalone copy. For a one-way link, say which node should point to the other. A copy can include private notes and unsent questions. Neither operation sends a task.

## Running AI Tasks from a Node

Tasks for the same Codex conversation run in order. Different conversations can run concurrently, with up to four routed tasks active at once. The project still allows a single write claim at a time. Check each task’s progress in **AI Tasks**. Available actions depend on its current state and the connected service.

1. Double-click [SetupOrRepair.cmd](SetupOrRepair.cmd) when using the machine for the first time. The script will automatically open this page, connect to the directory, and attempt to start the AI service. The **Connection Status** in the upper-right corner separately displays directory connection and AI service status. When the web page shows the service offline later, click the purple **Start Local Service**, and follow the browser prompt to open the local launcher.
2. Once connected, open **AI Tasks** in the top bar. The default model, reasoning effort and approval settings apply across projects without affecting running tasks. If you leave the model and reasoning effort unset, the local Codex defaults apply. The service supplies the available options. Approval defaults to **Ask Every Time**, which can be explicitly changed to **Review for Me**. In **Task History**, the project filter starts at **All Projects** and applies to **In Progress**, **Pending**, **Interrupted** and **Completed**. Filtering does not change which tasks run.
3. Use [Add AI Task](#adding-an-ai-task) to save a destination and settings for each task. A draft can restore your unsaved text and selections. When offline, open **Connection Status**, reconnect and submit the saved task. If the service predates conversation selection, finish active work and restart the updated AI service first.
4. When authorization or answering questions is needed, the local service plays a single system notification sound and actively pops up an interactive card in the bottom-right corner, allowing direct approval, rejection, or reply input without first opening the task list. The sound does not rely on the browser's auto-play permission and continues to trigger even after switching web pages. The same question is not repeated when waiting, refreshing, or displayed across multiple pages; a new question will trigger a fresh reminder. Volume follows system settings, and if playback fails, a prompt appears within the card without affecting the ability to reply. The card displays the project, node, and operation instructions; when unresponded to, you can click outside the box to collapse it, with draft inputs preserved. The same question will not reappear during polling. To reopen the card, select **AI Tasks** at the top when it shows **Awaiting reply**, then select **Review or reply at the bottom right** on the task. New questions will reappear and, if writing fails, a local prompt appears with the option to retry—progress is preserved even after refresh. After you respond, **Reply sent** means the page has saved your reply. **Reply forwarded** means the service has passed it to Codex. Check the task for further progress.
5. Open **AI Tasks**. **In Progress** starts expanded and includes running and queued tasks. This panel lists each task only once. In Node Details, queued tasks stay under their conversation with their current status. Expand a task under **Completed** to read the request and answer. The [unread count](#viewing-notes-and-answers) tracks new final answers. The web page then re-reads local tags, custom nodes, Trash, structure, and detail records. When changes occur in published summaries or registered materials, the service checks and builds HTML as needed; upon confirmation of a new version, the page automatically loads the update. If editing is in progress or an operation window is open, refresh only after saving or closing to preserve the view and saved content. Build failures are indicated in the task status, but previously saved files can still be verified.

After completing the release and build in the App's continued chat or other local operations, switch back to the Research Helm page for the connected directory. The web page will immediately verify the new version on the disk. While the page remains visible, it checks for file changes every five seconds. The page will only refresh if the released content has actually changed. Edit and operation windows continue to follow the above delay rules.

### Managing the queue

- **Send one saved task.** Under **Pending**, expand the task and select **Send**. If the task is claimed or its status is uncertain, check the task record and original conversation first.
- **Conversation in use.** Leave the task in the queue. The service sends it automatically when the conversation becomes available. If Codex is holding the conversation open, restarting Codex may release it. A **Queued** label alone does not indicate this problem.
- **Edit a queued task.** Choose **Edit** and wait for the editor to open. Only that task pauses. Other work can start. Edit the text and keep the existing images in order. **Save** returns the task to its original queue position without interrupting work already running. Closing without saving requeues the original text. If this tab kept your draft, reopening the same revision restores it without sending it. If the draft could not be stored, **Discard and Close** discards the unsaved text.
- **Cancel Send** returns that task to **Pending** without deleting it. You can edit it or send it later. Several tasks can wait in the queue at once. With a compatible service, you can edit or cancel an ordinary queued task if it is the only task in its batch. These controls are unavailable for refinement requests.
- **Check before retrying.** If the editing session expires, closing the editor will not requeue the task. Check **Pending** before sending again. If you see **Service disconnected**, **Checking task receipt** or **Stop not confirmed**, reconnect as needed and check the latest record and the original conversation. Do not repeat an unconfirmed action.

### Resuming and Deleting Tasks

- **Interrupt active work.** Under **In Progress**, use **Interrupt Task** on a running task or one waiting for a reply. For an older batch containing multiple tasks, **Interrupt Entire Batch** asks for confirmation and affects every task in that batch. A stop request is not confirmation that work has stopped. Files already written stay in place.
- **Continue interrupted work.** Open **Interrupted** in the top panel or under the conversation in Node Details. Check the reason, last progress and any files already written. If a claim is still active, check the original conversation first. When available, select **Continue** and confirm to have the AI review progress and finish the remaining work.
- **Hand off a task.** Right-click a pending or in-progress task and choose **Copy Handoff Instructions**. For an interrupted task, expand the record to copy the instructions. Copying does not send the task or transfer an active claim.
- **Delete a task.** Right-click the task or focus it and press Shift+F10. Select **Delete** and confirm. Deleting active work may interrupt the entire batch. The original request, results, Codex conversations and files are preserved. In **Change History**, **Undo** restores the task and its results without resubmitting it. **Redo** removes it again.
- To permanently remove a local task, use [Storage Management](#storage-management) to preview the full impact and confirm personally. You can let the assistant filter by task ID.

Before submitting a new task, the page first saves the current detail and verifies the structure write-in, then passes the current node path to the service. At the start of each batch, the service re-reads the current published details and personal edits of the target node.

After a session is established for an ongoing task, the card displays the **Open in Codex** link. Once the task is completed, you can expand the corresponding record under **AI Tasks → Completed** in the top bar or under **Completed** in the corresponding conversation in Node Details and click the same entry to return to the original session. This entry is also available when task service is offline. The entry is omitted if old result records lack session information. If the browser prompts, allow opening the Codex Desktop App.

Right-click the task card to also view the current available jump entries.

The blue “Answer” panel shows the original final reply in Markdown. When you open Research Helm locally, you can follow links to local reports. Expand “Additional Records” to see any written files followed by the execution and verification notes. A shared reply appears as “Batch answer”. If a result record has no saved answer, expand “Activity Log” to see the processing notes.

A saved conversation link survives closing the page or restarting the computer. If Codex has the conversation open for writing, wait until it is free and retry, or choose a different target explicitly. The task stays saved. A failed connection or missing metadata does not prove deletion. If Codex confirms deletion, Research Helm disables the link and waits at least seven days for a second confirmation before unlinking it. A confirmed restoration makes it usable again. Node refinement keeps its own editing session.

**New Conversation (Once)** gives each task its own fresh conversation when it runs. The service releases the writer after the task finishes. Use **Open in Codex** on the record to continue there. This leaves the node's usual target unchanged.

Closing the page leaves running tasks active. Reopen the page and reconnect to view, approve, answer or stop them. When all pages close, the service can release idle sessions. If a page disappears without notifying the service, its last heartbeat can count as active for up to 150 seconds. The local service can remain available without continuously calling the model.

### Refining Node Details

Right-click a node and open **Refine Node Details**. Check the selected model and reasoning effort and choose **Start Refinement** to send the node to an independent Research Helm editor. The [editing guidelines](agents/overview-editor/AGENTS.md) keep the main findings in Research Helm and detailed derivations in the supporting materials. The existing results are presented with bold conclusion subheadings and brief body text, highlighting the research thread, core insights, and significance, as well as current progress. Only the selected node is processed, with references to the original node, without automatically handling subtrees or existing AI tasks.

New refinement conversations in Codex use the name `Helm Node Refiner · <project name>`. The project name is the one currently shown on the project tab, including any saved changes. This also applies when refinement continues in a new conversation. Reusing or resuming an existing conversation preserves its name.

Only **Start Refinement** saves and submits the automatic request for the original node. The global approval setting still applies. If submission fails, retry from **Refine Node Details → Start Refinement**. Research Helm can reuse an unchanged pending template, including one saved by an older page. If you edited the request or added instructions, open and submit that saved task directly. If the service lacks editing support, update it before retrying.

### Approvals and Local Services

**Review for Me** uses [Native Auto-Approval](https://learn.chatgpt.com/docs/sandboxing/auto-review). The reviewer evaluates requests for permission. Work proceeds only if approved, and the task panel displays the most recent approval result and reason. Approval not granted, timeout, or cancellation does not automatically proceed; task scope, research decisions, and other issues are still for you to answer in the bottom-right corner. Auto-approval uses additional model calls. Settings do not relax existing workspace or network restrictions, nor modify global Codex configuration; it only affects the next batch of tasks and does not take over already pending operations awaiting your approval. The option is unavailable if locally unsupported or configured to be disabled; saved but expired modes will block submission and prompt reselection, without silent switching.

The machine's buttons invoke the fixed launcher via the current user's `research-atlas-share://start` protocol, with the backend using the installed and logged-in local Codex. Double-click [SetupOrRepair.cmd](SetupOrRepair.cmd) to register this instance's protocol for the current Windows user. If the AI service is offline and you want to use it, click **Start Local Service** under **Connection Status**. The program includes a built-in Windows x64 Python; during initialization, service startup, and web page updates, it is prioritized over any other Python installation or environment variable changes. To move the registered Research Helm directory, first run `.\runtime\python\python.exe -X utf8 tools/node_agent_launcher.py --unregister` in the original directory, then move it and run "SetupOrRepair.cmd" in the new directory. If the protocol is already assigned to another active instance, initialization will prompt registration failure and display the log path.

If you close the page, running work can continue. Reopen the same page and reconnect to the workspace and AI service to [manage the queue](#managing-the-queue). To check service status or stop a whole batch by ID, run the corresponding command in the Research Helm directory.

```powershell
.\runtime\python\python.exe -B -X utf8 tools/node_agent.py status
.\runtime\python\python.exe -B -X utf8 tools/node_agent.py stop <batch_id>
```

If the service unexpectedly exits, the previous batch will not be automatically re-run. Please first verify the original session, the actual files written, and the task status, then decide whether to resubmit. Service diagnosis records are located at `local/node-agent/`.

## Registered Projects

Home displays currently available projects. Removed projects can be found in “Trash”. After opening a project, view the original files from the “Materials” tab in node details. When moving the workspace, maintain relative paths and verify cross-disk links.

## Status Guide

| Label | Meaning |
|---|---|
| `[WORKING]` | A direction personally driven by the user, typically retaining only one or two; a prominent blue solid label with node borders |
| `[TODO]` | Clarify to-do items; orange node border, separate recording from scientific evidence |
| `[OPEN]` | Open issue: unresolved questions requiring research to answer, for example, connections with statistical physics |
| `[VERIFIED]` | Source has been recorded with corresponding verification; specific verification object and scope see details |
| `[QUESTIONED]` | A specific unresolved challenge to an existing conclusion, interpretation or piece of evidence. State the concern and identify the evidence that needs checking. Shown in yellow. |
| `[UNKNOWN]` | Insufficient existing materials to determine current status |
| `[CONFLICT]` | Inconsistencies between sources exist; red |
| `[INVALIDATED]` | conclusions previously negated or superseded by subsequent evidence; gray |

Use WORKING, TODO and OPEN for work you explicitly designate. Exploring a direction with AI does not automatically mark it WORKING. Use OPEN for a specific open question. Untested material can remain untagged. A node tag describes the whole node. Check each finding’s evidence separately.

Yellow "Pending Confirmation" indicates that content or structure has changed. Confirming changes will not clear TODO items nor alter scientific evidence. A branch may simultaneously include verified, questionable, and pending conclusions; please verify the conditions and sources for each item in the details.

## File Layout

| Location | Content saved |
|---|---|
| `helm.html` | Open generated web page offline |
| `data/projects.json`, `data/workspace.json` | Project registration, web page name, and workspace configuration |
| `data/bases/<PROJECT_ID>/` | project directory information, snapshot, and current version pointer |
| `data/notes/`, `data/images/` | Node notes and Research Helm illustrations |
| `data/material-files.json` | Windows native file identifier and most recent path, original files remain in their respective directories |
| `interactions/` | Web editing, self-built nodes, hierarchy, research updates, record confirmation, tasks, and task result records |
| `interactions/personalization/language.json` | Explicit language selection and the time of the selection |
| `interactions/personalization/node-style.json` | Current node style and a set of custom presets |
| `agents/project-template/` | Rules and navigation guidelines for creating a research project |
| `src/`, `tools/`, `build.py` | Web source code, local tools, and build entry points |
| `runtime/python/` | Windows x64 Python provided with the program |
| `local/` | Machine-specific records, program backups and legacy project recovery files |
| `local/project-folders.json`, `local/pending-project-location.json` | Windows folder identities for this computer and the recovery record for an interrupted [location change](#switching-projects). Keep these local to this computer. |
| `tests/`, `folder for AI/` | Application tests and AI work materials. Keep research scripts and outputs in their own project. |

Research materials are continued to be maintained by each research project. Research Helm uses stable IDs related to nodes and sources, with web material entries pointing directly to actual files or folders. When migrating workspaces, preserve relative directory structures and verify that cross-disk absolute paths remain accessible.

When backing up personal work, save complete `data/`, `interactions/`, and folders for each research project. The initial title, description, and parent node at creation are stored in `interactions/custom-nodes/`; subsequent body content and material edits are stored in `interactions/node-edits/`; drag-and-drop hierarchy and order are stored in `interactions/workbench-state.json`. Notes, imported images, and AI records for the same node are distributed as listed in the table above. Additionally, back up original materials outside these directories. Users who previously had their entire research folder moved should also verify `local/project-trash/`. Program update backups are only for restoring the program and web interface.

## Updating and Validating

Run the following command in the Research Helm root directory to regenerate the web page using the current project snapshot, research updates, and personal records, then verify the generated result.

```powershell
.\runtime\python\python.exe -B -X utf8 .\build.py
.\runtime\python\python.exe -B -X utf8 .\build.py --check
```

When submitting research progress to Research Helm, first record the results in the original project record, then select the submission method according to [Research Project Guide](agents/project-template/Research-Project-Guide.md). When updating a registered summary, edit the file identified by the registry’s `overview` field. Keep the registry unchanged.

Changes in source fingerprints can be viewed in build output and `local/source-sync.json`. Verify the materials affected in this project before updating the corresponding fingerprint. If the web page is indicated as lagging behind input, rebuild and check again; if missing files, references, or hierarchy errors are indicated, fix the corresponding input first.

For interface maintenance, see the [project rules](AGENTS.md). Run write tests on an isolated copy.

## Choosing an AI Model

Set the global default model and reasoning effort in the top "AI Tasks" section. Available options come from local services and list only GPT 6 and higher models. The default remains Codex. New defaults apply to future submissions that use global settings. Each [saved task](#adding-an-ai-task) retains its own overrides. Refinement and the [AI Web Assistant](#starting-the-ai-web-assistant) remember separate menu choices. When you change the global model, an incompatible global effort reverts to the new model’s default. You may also specify a model and reasoning effort individually for each new task.

This device's service prioritizes the Codex desktop app companion program installed for the current Windows user. After app updates, simply restart the service to reestablish connection—no system PATH modifications are required.

Global defaults are saved in `interactions/agent-settings/global.json`. Previous project setting files are retained and not automatically propagated to all projects; when no global values are set, model and strength continue to use Codex, and approval is requested each time.

## Starting Points for AI

| Task | Read first |
| --- | --- |
| Query nodes, locate tasks, operate connected web pages | [Research Helm Assistant](OVERVIEW_ASSISTANT.md) |
| Take over a task, claim it and record the task result | [Interaction Records and Task Handoff](interactions/README.md) |
| Submit research progress or organize nodes | [Research Project Guide](agents/project-template/Research-Project-Guide.md) · [Independent Editing Standards](agents/overview-editor/AGENTS.md) |
| Maintain the program or review recent changes | [Project rules](AGENTS.md) |
