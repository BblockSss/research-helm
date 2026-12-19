# Research Helm User Guide

**Double-click [SetupOrRepair.cmd](SetupOrRepair.cmd) the first time you use Research Helm.** It opens the page and connects it to this workspace. For everyday use, open [helm.html](helm.html) directly or use a bookmark. Select a project, then click a node in the mind map or outline to review the question, findings, progress and supporting material.

Research Helm brings project progress together in a mind map and outline. Each project’s AI assistant submits research summaries and sources to nodes. You can follow links to the original material, take notes, confirm changes and start AI tasks.

Agents maintaining this project should read [AGENTS](AGENTS.md) first. For AI tasks from the page, see [Interaction Records and Task Handoff](interactions/README.md). The [English example](../example-project-en/project-memory/STATE.md) and [Chinese example](../example-project-zh/project-memory/STATE.md) have independent records. Use either one in either interface language. Each has a tour and a research example. Open Exploration 1 in the English project to see a saved reply. Exploration 2 has an unsent question.

| What do you want to do | Common entry points |
| --- | --- |
| Read and Search | [Switch Project](#switching-projects) · [Mind Map and Outline](#mind-map-and-outline) · [Search and Filter](#search-and-filters) · [Related Node](#related-nodes) · [Read Materials](#reading-materials-in-floating-windows) · [Map Shortcuts](#map-shortcuts) |
| Adjust display | [Personalization](#personalization) · [Node style](#node-styles) · [Detail width](#node-details-width) · [Focused branch](#focusing-on-a-branch) |
| Content organization | [Create project](#creating-a-project) · [Create node](#creating-an-independent-node) · [Move branch](#moving-branches) · [Work status](#work-markers) |
| Writing and Research | [Edit Node Details](#editing-node-details) · [Cite Materials](#citing-materials-in-text) · [Manage Related Files](#adding-and-managing-related-files) |
| Notes & AI | [Write Note](#writing-notes) · [Submit Task](#running-ai-tasks-from-a-node) · [View Answer](#viewing-notes-and-answers) · [Resume After Interruption](#resuming-and-deleting-tasks) |
| Verify and Restore | [Confirm Changes](#reviewing-content-changes-automatically) · [Edit History](#change-history) · [Trash](#removing-projects-deleting-nodes-and-restoring-items) |
| Workspace Maintenance | [Backup](#file-layout) · [Storage Management](#storage-management) · [Program Update](#checking-for-updates) |

## Opening Research Helm

- **Offline Reading**. Double-click [helm.html](helm.html) to view the last synchronized nodes and structure. To open local materials, the original file is required. To view private notes and task result records, a connection to the original directory is needed.
- **Edit and save.** If you opened the HTML file directly in Chrome or Edge, use **Connection Status** in the upper right to authorize the folder containing the page. You can edit and save with just the folder connection, even when the basic service is offline.
- **Local operations.** You can create a project, revert a research update or locate a linked file without installing or signing in to Codex. When you use one of these features, Research Helm reuses a running service or requests a local service on demand. If the browser asks to open the local program, allow it. Once connected, Research Helm continues the operation.
- **Run AI tasks.** Install and sign in to Codex on this computer. Setup tries to start the AI service. If it is offline, open **Connection Status** and click **Start Local Service**.

For everyday use, open the HTML file directly, even after restarting your computer. Research Helm checks service status when the page opens, refreshes or returns to the foreground, and every five seconds while visible. These checks do not launch a local program from a directly opened file. A page opened through setup can restart the basic service through its active folder connection. It stops trying automatically after three failed attempts. The directory service exits after 30 minutes without a web request.

If the browser blocks a launch or you dismiss the prompt, keep your draft open and retry the action. If you are waiting for confirmation of a change, check the result before trying again. If the folder disconnects, save or copy any unsaved text before refreshing. Run **SetupOrRepair.cmd** again if you moved the program folder or need to repair its launch registration.

### Using Dialogs

Click the blank area outside the popup or press Esc to close only the topmost window each time. Clicking the blank area inside the box or dragging from inside to outside will not close the window. Unsaved drafts will be prompted; please wait for the write operation to complete during saving. Closing the change window does not confirm the changes.

[Floating readers](#reading-materials-in-floating-windows) stay open when you click outside. Esc closes a reader only when it has focus.

When the popup is open, move the mouse over the node details exposed, and you can still use the scroll wheel or trackpad to scroll up and down for convenient reference when composing AI commands. Scrolling will not close the popup or remove input focus; when the mouse is within the popup, scrolling works as usual for navigating the popup content.

### Switching Projects

Select a project card on the home page to open its mind map. The project bar opens by default and shows the project tabs and description. Select a tab to switch projects. Click "All Projects" or the icon in the upper left corner to return to the home page.

When more canvas space is needed, click “Collapse project bar”. Click the project name in the top-left corner to expand it. After refresh, the project panel will automatically expand. Node selection, branch expansion status, filtering, zoom level, and canvas position are saved separately per project.

- Drag a project tab with a mouse or touchscreen to reorder it, or focus the tab and press Alt+← or Alt+→. An indicator shows where the tab will go. Press Esc or drag the tab out of the project bar to cancel. On narrow screens, the bar scrolls automatically as you drag a tab near either edge. The order is saved with the Research Helm directory and is retained upon refresh or rebuild. While dragging, the current project remains unchanged; the internal order within the mind map is managed independently.
- The color bar at the top of the project tab indicates work status: orange when TODO is present, blue when only WORKING is present, and no color when neither is present. Pending changes are indicated by separate text notifications.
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

Press `/` to enter the search box. Click the “Filter by Tag” on the right to expand the tag row; after selecting a tag, you can collapse this row, and the condition will remain active. Select “All” to clear the tag condition.

- Search, tag filtering, and "Expand All" apply only to the current project. When focusing on a branch, the scope is further narrowed down to that branch. Cross-project associations will indicate "Switch Map"; clicking it will take you to the target project.
- Type a keyword to see matching nodes and snippets. Use **↓** or **Enter** in the search box to jump to the next match. Use **↑** or **Shift + Enter** to go back. You can also click the arrows beside the search box or in the floating details panel.
- The counter counts individual occurrences, including repeated words in the same note. Each jump selects the node, opens the relevant tab and record, and scrolls to the match in gold. Other matches stay purple. After the last match, the next jump returns to the first.
- Connect the directory to search **notes, AI task messages, answers, Additional Records and Activity Log entries**. You can still click a snippet in the node details to go directly to that section. For published summaries, tags and URLs, the full text opens in the results list. Clearing the search restores the original introduction. Search excludes deleted records, earlier task revisions, lists of files written by tasks and attachment contents.

### Reading Node Details

- **Overview**. Explains the meaning of the title, corresponding to the node descriptions on the mind map. Below follows the research directions, existing results, current progress, and next steps. Empty columns will be hidden; the research timeline is initially collapsed and will automatically expand when a search match is found. Click the + next to "My Notes" to add a note.
- **Materials**. Click an underlined name to [read a file beside the map](#reading-materials-in-floating-windows). Related Files lists each source’s number, name, path and available ways to open it; partial text can be expanded to show excerpts. The "AI Background Materials" section stores project rules, status, and handoff instructions, defaulting to collapsed state. Hovering over citation numbers in the main text displays the name and path; clicking them navigates to the corresponding entry. The same material shares one unique number within this node. When copying and continuing a reference, the citation correspondence is automatically included.
- **AI Tasks**. View pending, awaiting continuation, and completed tasks for the current node. Press R to jump directly here.
- When nodes have external resources, the details display "Reference Links"; clicking it opens in a new tab. The link name and address are also included in search and "Copy Handoff Notes". External web pages require internet connection, but local summaries can still be read offline.
- Process nodes can display flowcharts with roles and arrows before key points, first outlining steps and responsibilities, then explaining critical stages; process text also participates in search and continues with copy explanations.
- VS Code uses its [official local file link](https://code.visualstudio.com/docs/configure/command-line#_opening-vs-code-with-urls); you must have VS Code installed and registered with the `vscode:` protocol locally. If the browser asks whether to open Visual Studio Code, allow it. Paths are parsed according to the relative material links of the current HTML file, including Unicode characters and spaces. Web materials opened via HTTP can be viewed using a browser.
- Related files can also be opened using **File Explorer** to open the folder containing the file and select the file. On Windows, directly open HTML, connect to the Research Helm directory, and register the local startup entry. Allow opening when the browser prompts; AI services can remain disabled.

### Reading materials in floating windows

In **Node Details → Materials**, click an underlined name to open a read-only window. Click the highlighted name again to close it. In edit mode, clicking a name still edits the label.

**Read a newly linked file.** Save the link, then click the name in the same tab. You can keep the rest of your windows open. If the browser asks to open the local program, allow it for this copy of Research Helm. The reader works independently of the AI service.

**Try the English example.** Select **Research Project Template**. On its root node, open **Materials** and click **Research Helm README**. Move the window to one side and select a different node. The guide stays in view.

**Read while you work.** Drag the title bar to move the window. Drag an edge or corner to resize it, or double-click the title bar to maximize or restore it. Open a second file to compare the two side by side. Each window scrolls independently. Click inside a window to bring it forward. Readers stay above the map while you switch projects, edit a node, write a note or draft an AI task.

**Close a window.** Click **×**, or click inside the reader and press **Esc**. Press **Esc** again to close the next reader. If a picture is enlarged, the first press closes the picture. Click back in the map or editor to use its usual shortcuts.

**Read an updated file.** The reader loads the file when you open it. If someone edits the original, you can finish reading the current text. Select **File changed · Refresh** in the title bar when you are ready to reload just that file. The reader tries to keep your place.

**Pick up where you left off.** Reloading the same browser tab reopens the files and restores the window layout and reading positions. A new tab starts with no readers open. When you close a reader, the browser remembers its last non-maximized size for the next file you open in this workspace.

**Supported files.** Markdown displays headings, tables, formulas and local images. Relative links and images use the file’s own folder. Click an image to enlarge it. Remote images stay unloaded. Other text files keep their line breaks and indentation. For PDFs, use **Open in Browser**.

**If a file will not open**

- If a file is temporarily unavailable, select **Retry** when it becomes available again.
- For a file over 2 MiB or an unrecognized encoding, use **Open in VS Code**. The reader supports UTF-8, including files without a byte order mark. It also accepts UTF-16 and UTF-32 with a byte order mark and Chinese GB18030 text it can identify reliably.
- If the reader disconnects, select **Retry** and check for a browser prompt. If a saved link still needs permission, use **Retry** to review the path on this computer. Run **SetupOrRepair.cmd** on first use, after moving the program folder or to repair a broken launcher registration.
- If the original has moved, check the current path shown in the reader. If Research Helm cannot verify the file’s identity, check the node’s link. A replacement file can have the same name as the original.
- If you see a private key warning, check the file locally. Keep credentials out of shared materials.

## Checking for Updates

This copy checks for updates only when a release source has been configured. Back up the entire workspace before changing versions.

When a release repository is configured and an open page is connected to the local basic service, Research Helm checks for a new release in the background at most once every seven days. Tabs in this workspace share the check. An offline page without that connection makes no request. The check reads release information only. It does not send research data, start AI, download a package or install anything.

The top-left version label shows the major and minor numbers, such as `v1.0`. Hover over it or open the update dialog to see the full version, such as `v1.0.12`. A red dot indicates an available update, including a patch that leaves the short label unchanged. Click the version number to read the release notes. Closing the panel leaves the reminder in place. You can also select **Check for Updates** at any time. Background failures stay silent. A manual check can show connection or access errors. To use the local launcher, connect the folder containing this page and run `SetupOrRepair.cmd` once.

Select **Download Update** to download and verify the package. Choose **Later** to keep working. Reopen the version panel to install the verified package offline or check for a newer release. A replacement download must pass verification before Research Helm removes the previous package.

Before installation, save your edits, close other Research Helm pages, and wait for the task to complete. Click **Restart and Update**. Research Helm will check local packages and disk space, back up the old program and web interface, rebuild, and verify the web interface. If the local service for this workspace was previously running, Research Helm will first gracefully shut it down, then confirm the new service is ready upon installation. The current page will automatically refresh, and the computer will not restart.

If the node, edit, hierarchy, or confirmation records in the web page differ from those on disk, updates will stop. Keep the old web page and first verify the differences. When installation, reconstruction, or service startup fails, Research Helm will attempt to restore the original version. After an unexpected interruption, you can run "SetupOrRepair.cmd" or check for updates again to recover. Backups are saved locally at `local/program-backups/`. After a successful update, retain the backup from before this update and clean up the downloaded packages. If automatic recovery is not completed, click **View Recovery Instructions**, keep the backup and workspace, and avoid directly overwriting the directory.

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

- **Save Custom Style** Save a set of dimensions and display settings; adding again will replace the previous custom style. Saving a preset does not alter the current mind map.
- **Apply to all nodes** Apply the preview to all mind map projects, including the root node. You can always revert to the original preset. Settings are saved in the current Research Helm directory's `interactions/personalization/node-style.json`. When saving for the first time, follow the prompts to connect the directory.
- Press Esc or click outside the box to close the window. Unapplied previews will not alter the mind map. Style adjustments preserve the main text, search, hierarchy, and saved records, and do not generate pending changes.

## Node Details Width

Drag the left edge of the node details to adjust its width; after releasing, the width is automatically saved. The regular view and "web full screen" view each remember their own width and restore it when switching projects, reopening details, or refreshing the page. Settings are saved in the current browser. You can also fine-tune the width using the left and right arrow keys when the edge has keyboard focus.

Press Esc or lose focus during dragging to cancel the current adjustment; if saving fails, restore the original width and prompt. When the window narrows, temporarily restrict it to the available range, then restore the previously saved width after enlarging the window.

## Mind Map and Outline

"Tag Filtering" is collapsed by default. After expanding, click the **ⓘ** at the end of the tag row to view [meaning of status](#status-guide). The currently selected tag will also be displayed on the filtering button.

Switch between “mind map” and “outline” to the left of the search bar. The outline lists nodes at the same hierarchy and order, preserving current expansion state, search, and filtering. Click a node title to view details, double-click to expand or collapse sub-branches. Display work tags, pending confirmation marks, notes, AI task counts, and unread alerts after each node. Right-click a node to open the original action menu.

The "Fit Map" in the bottom-right corner adjusts the expanded nodes to fit the canvas. "100%" restores the original scale, while "Locate" displays the selected node at 100%. Click "Full Page" or press Shift+Enter to fill the browser content area with the mind map. When in full screen, clicking a node reveals its details; clicking outside the panel collapses the details, and pressing Esc again exits full screen.

### Working with Large Projects

- **Expand All** will clear the current filter. When expanding displays 2,000 or more nodes, the webpage will prompt you before continuing. Canceling will preserve the search, filter, and expansion states. You may first [focus the current branch](#focusing-on-a-branch), expanding only that branch.
- When creating a sub-branch or moving a node, count from the root node starting at layer 1. A warning will appear when deepening beyond layer 400; the maximum allowed depth is 500 layers. When moving a whole branch, the folded sub-nodes are also included. If the limit is exceeded, please select a position closer to the root node. Existing deep branches can still be moved upward or reorganized at the same level.
- **Web Synchronization under Auto-Connection** uses the size of the entire POST body, including the application header and the HTML file. When reaching 100 MiB, a first notification is issued for the same browser and webpage path; thereafter, the connection status can be viewed. It is recommended to place lengthy texts in research materials, keeping summaries and citations within nodes. Cleaning notes or task result records typically does not reduce webpage size.
- Stop this web page transfer when exceeding 128 MiB, and retain the original web page. If you are prompted that node records have been preserved, do not re-enter them. First, back up your workspace and verify the latest record to ensure it has been saved to disk. Then, you can run `.\runtime\python\python.exe -B -X utf8 build.py` in the Research Helm directory to rebuild the web page. Rebuilding does not lift the transfer limit. Alternatively, you can directly open the web page, manually connect to the directory, and use browser authorization for read and write access.

## Map Shortcuts

First, click a node or an empty area on the map, then use the arrow keys to navigate according to actual hierarchy and personal preference: **Vertical layout: ← parent node, → first child node, ↑↓ to move between sibling nodes; Horizontal layout: ↑ parent node, ↓ first child node, ←→ to move between sibling nodes.** When entering a child node, the current branch automatically expands; if no corresponding node exists, stay at the current position. The newly selected node automatically centers and maintains its zoom level; nodes outside the search and focus range will not be selected.

Press `]` to expand the current node or `[` to collapse it. The corresponding full-width bracket keys also work. Repeated presses keep the same state.

**R** jump to the AI task record of the current node detail and expand “Completed”.

**Ctrl+↑ / ↓** zoom in or out on the mind map by 10% per action. **Shift+Enter** toggle full-screen web view. **Esc** first close the floating detail panel, then exit full-screen web view.

**Ctrl+Z** undoes the most recent node structure adjustment in a mind map or outline. **Ctrl+Shift+Z** redoes the previously undone structure adjustment. After making a new structure adjustment, the redo history for the current project will be cleared. When the cursor is in a text box, text editing undo and redo follows browser rules. "Change History" supports step-by-step undo and redo of saved operations. Records that cannot be restored will be explained in the window.

**Delete** Passes the current focused node to the existing Trash confirmation window; after confirmation, the node and its child nodes are moved to the Trash and can be restored. The root node of a project cannot be deleted. These map shortcuts are not triggered in input fields, detail editing, popups, or menus. Other modifier-key combinations retain their original functionality.

## Related Nodes

On the "Overview" tab in Node Details, find "Related Nodes" and click the title with ↗ to navigate. Entries marked "Switch Map" will switch to the target project. If the target is already in Trash, clicking it will open Trash; after restoring, you can view it. When no association exists, click the **Edit** button at the top of the details to see an empty field.

- **Add**. Click the **+** next to a column, or right-click the column and select **Add related node**. Search by name, path, or ID, verify the project and hierarchy, then click the target. Current nodes, already associated targets, and their reference entry points will not be duplicated.
- **Add from copied address.** First, copy the address of the target node, then right-click the node you want to associate, and select the target from [Link to a Copied Node](#copying-a-node-address).
- **Remove**. Right-click the target entry and select **Unlink**. Only removes the link in the current direction. The target node, body, note, task, and material are all preserved.
- **Save**. Direct additions or deletions during reading will trigger a save. When editing or having unsaved drafts, the associated content will be saved together with the main text. On first save, follow the prompts to link to the directory. The saved state can be restored using the **Undo** button at the top of the details panel.

Adding an association from A to B does not automatically create a reverse link from B to A, nor does it alter the parent-child relationship. The two independent nodes still retain their own body, notes, and tasks.

To share content across branches, see [purple reference nodes](#reference-nodes-and-shared-content). To send someone the text path to this node, see [Copying a Node Address](#copying-a-node-address).

## Reference Nodes and Shared Content

Nodes with a purple "Reference" tag are entry points to the same content across different branches.

Click "Reference" to read in the current detail panel; only click "Locate Original Node" to navigate. Each branch expands and collapses independently; references serve as terminal entry points, do not copy the original node's subtree, and do not receive child nodes. References can be moved; moving a reference to Trash only hides this entry point, leaving the original node and other references intact. When the original node is in Trash, shared content remains accessible through other entry points; only after restoring the original node can you locate it.

Reference entries share the original node’s content and work tags. The browser collects notes, tasks and replies across all entries. It prefers personal text saved on the original node. When none exists, it uses the latest personal edit from the older reference entries. Older files and revisions stay where they are. New notes, requests and text edits go to the original node. An existing note or task keeps its own record when edited.

Changes in the body are uniformly generated by the program into a diff of additions and deletions; confirmation is required only once from any entry point; changes in referenced positions or pointers require separate confirmation. Creating a reference or collapsing a branch does not trigger body confirmation and does not reset the existing confirmation baseline.

## Creating an Independent Node

Right-click on blank areas of the map to select **Refresh**, which directly reloads the local HTML. Before refreshing, save the current project, selected node, filters, zoom level, and canvas position. When directly modifying the project release summary outside of Research Helm, run the build first, then refresh the page. AI tasks submitted through Research Helm follow the automatic update process described below.

Right-click in the map's blank area, select **New Node**. Only fill in the title; the description can remain blank. No parent node needs to be selected. After saving, the view automatically positions on the new node, which initially has no connections. You can drag it to an existing node in the current or another project to categorize it, or accept other nodes as its children.

Right-click on a node and select **New Subbranch**, fill in the title and optional description, save it, and it will automatically become a sub-node of that node and expand to locate it. Supported for project root, regular nodes, and user-created nodes; reference entry points remain at leaf nodes. The new window directly displays which node it belongs to, eliminating the need to select a parent node again.

When entering via "SetupOrRepair.cmd", saving can be done directly. Only when opening an HTML file directly and the directory is not connected, must you use the desktop version of Chrome or Edge to select the **Research Helm root directory containing the current HTML** and grant authorization. New nodes are saved in `interactions/custom-nodes/<NODE_ID>.json`; after refreshing or regenerating the HTML, they are reloaded from the connected directory. Titles, descriptions can be edited further, and support notes and AI comments. Drafts are retained if authorization is canceled or writing fails, and you can continue filling in the form within the current browser session after closing the window.

Creation records for new nodes are saved in `interactions/custom-nodes/`; subsequent drag operations are stored in the workspace state. "Restore Initial Layout" restores the layout as it was when opened; the newly created node inherits its original assignment at creation time. To continue editing on another computer, carry the Research Helm directory and associated research materials, then connect to the new location via the web.

## Removing Projects, Deleting Nodes and Restoring Items

**Remove Project**. Right-click the top project tab, select **Remove Project**, verify the project name and directory name, then confirm. The project tab will be hidden, but nodes, notes, AI tasks, snapshots, and change history remain in Research Helm. The research folder stays in place, and `AGENTS.md`, `project-memory/`, and all personal files inside it are not moved, modified, or deleted. Removal and restoration are handled by the local launcher, without requiring AI invocation. If the launcher is not registered, run `SetupOrRepair.cmd` first.

**Restore project.** Click **Trash** at the top, then click **Restore Project** in "Research Projects" to reassociate with the original folder. If the folder has been moved, renamed, or replaced by a folder with the same name, move the original folder back to its original path first. Alternatively, you can undo or redo the removal operation in the "Change History".

**Old Trash**. If the old version has moved the research folder into `local/project-trash/`, a separate prompt will appear before restoration asking whether to return it to its original location. Restoration will stop if a folder with the same name already exists in the original location to prevent overwriting. Please retain these old-trash recovered files when making backups.

Right-click a node and select **Delete**, or select a node in the mind map and press **Delete**. A window will list the nodes included in this operation. After confirmation, the selected node and all its child nodes will be moved to the Trash; the project root node will be retained. Both newly created nodes and existing project nodes support this operation.

At the top, **Trash** lists deleted branches by project, allowing you to view contained nodes and click **Restore**. Original content, titles, notes, comments, and research files are preserved; moving to Trash does not mean reverting tasks already handed to AI. Deletion and restoration do not alter the project's release summary nor confirm other structural changes.

Trash records are saved in `interactions/trash/<PROJECT_ID>.json`. On first operation, connect to the Research Helm directory. The node number at deletion is retained. Nodes moved to Trash can be restored from either Trash or "Change History," adopting the current preserved hierarchy. Restoration only adjusts the hierarchy and order of the structure. Existing descendants of deleted parent nodes are displayed after restoring the parent node.

On save failure, retain the original state and prompt within the window; if another window has been updated, refuse to overwrite and refresh before proceeding. Trash is used to restore branches and projects. For permanent cleanup of notes, tasks, or history records, first preview the impact in [Storage Management](#storage-management).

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

The research direction, current progress, and next steps for a new node can be filled directly during editing. Use “Add Finding” and “Add History Entry” to add entries, which can include subheadings, body text, or both. Newly added entries appear as “Personal Records” and can be removed during editing. Empty fields are automatically hidden in read mode, and blank entries are not written to the file. Filling, adding, and removing entries can be saved or undone together with this edit.

At the top of the node details, you will find **Edit** and **Undo** options. You can also select **Edit** by right-clicking the node. Clicking Edit enters the in-place editing mode. Then, click the text you wish to modify, and it will transform into an editable text box at its original position. The title, description, research focus, result title and body, current progress, next step, journey, boundaries, process description, reference links, and the names and descriptions of related files can all be modified.

Research Helm tracks regular files stored locally on Windows by their file IDs. It stores each ID and the most recent path in `data/material-files.json`. The original file stays in the project. The first build registers existing materials. The local service registers local files added through the page, and subsequent builds register any missing entries. When the Research Helm folder is connected and the local service is available, “Open in Browser” and “Open in VS Code” check the file ID and locate the original file even if it has been moved or renamed on the same volume. “File Explorer” locates it directly through the local launcher. Offline, the page uses the saved paths. URLs still open directly. If a file has been deleted or moved to another volume, edit the path of the manually added source to link it again.

When editing the text, click the text you want to modify and place the cursor at the target position. Both the edit hint bar and the right-click menu of the text input box provide **Insert Formula**, **Insert Image**, and **Add Material Reference**.

### Citing Materials in Text

1. Click **Edit** at the top of the node details, place the cursor after the text where you want to indicate the source, and click **Add a Citation**. If a text segment is selected, the reference will be placed at the end of the selection.
2. Check one or more materials of this node in the popup, then click **Insert Citation**. Single selection displays as `[2]`; multiple selections are grouped into one, for example `[1, 3, 5]`. The numbering corresponds to entries in the "Materials" tab. When the same material is referenced multiple times within this node, the same number is reused.
3. Click outside the node details to save. When reading, click any number in the citation to jump to the “Materials” tab and highlight the corresponding entry.

When materials are missing, click **Add Material** (file or URL) or **Add Folder** in the same reference popup. Research Helm switches to the “Materials” tab, expands a new entry, and places the cursor in the path field. After filling in the path or selecting a file or folder, click **Back to Materials**. Previously selected materials are retained, allowing you to continue selecting new materials before clicking **Insert Citation**.

When modifying a citation, enter edit mode, click the citation number already present in the text. A popup will check the material currently used for this group of citations. For example, to change `[1, 2]` to `[1, 3]`, uncheck the second one and check the third one, then click **Update Citation**.

**To remove a citation**, place the cursor just after the group of numbers. Press Backspace once to select the group, then again to delete it. Move the cursor after the first press to cancel. Alternatively, click the numbers, clear all checkboxes and select **Remove This Citation**. Both methods remove only this occurrence. Materials and other citations remain intact.

### Adding and Managing Related Files

**Reference local folder**. Right-click on the "Materials" tab’s list and select **Add Folder**, or select **Add Folder** in the "Add a Citation" popup window. Click **Choose Folder**, or paste the local path, one path per line. Supports quoted Windows paths and relative paths, for example `../Project/ExperimentalData`, calculated from the current HTML directory. Leave the title blank to use the folder name. Folders are listed alongside regular files and URLs in the same list, sharing continuous numbering. Select multiple items to insert a group of references at once; click any number to navigate to the corresponding entry.

Folders only provide **Open in File Explorer**, directly entering the directory. The system selects and opens only when Windows, local HTML, the current Research Helm directory is connected, and the local startup entry is registered. Allow opening when the browser prompts; AI services can remain disabled. When saving manually filled paths, verify the format; when opening, confirm the directory exists. When renaming, moving, or when the path points to a file, edit the manually entered path; project sources are updated within the research project. Selecting **Unlink Folder** from the context menu preserves the original directory and its contents.

Research Helm saves only directory paths and does not scan, copy, or modify directory contents. It does not track directories based on file identifiers. Adding or removing files within a directory will not trigger a source change alert.

Right-click an entry or the blank area below on the 'Materials' tab, and select **Add Related File**. You can also right-click the title of the node details to add related files if no related files exist for this node. New entries support two addition methods.

- **Paste path or URL.** Paste a local file path or HTTP(S) address into the path bar. When pasting multiple lines, enter one per line. Relative paths are based on the directory where the Research Helm HTML file is located.
- **Choose Files.** In Windows, click **Choose Files** at the bottom of the entry and select one or more files in the system dialog.

Connect the workspace folder before saving edits. Each file gets its own entry. Leave a title blank to use the filename. Excerpts from published sources follow the project’s publication record.

**Save and read.** Files selected in the system dialog are ready to preview once you save the link. For local paths you type or paste, review the new paths together in the confirmation window and select **Allow**. Cancelling leaves your draft open and the saved links unchanged. Once saved, click an underlined name to open the [reader](#reading-materials-in-floating-windows) in this tab.

**Change a link.** Edit the path of a manually added file and save. The previous reader closes. If a different file now occupies the original path, use **Choose Files** to select the replacement explicitly and save. Otherwise Research Helm keeps tracking the original file when it moves.

Right-click an entry and select **Unlink File**. In reading mode the change takes effect immediately. In edit mode it takes effect when you save the draft. The corresponding reader closes. The original file stays on disk. Other nodes keep their own links to the file. Use **Undo** to restore the association.

### Saving and Undoing Node Edits

Clicking outside the detail area normally saves the current edits. The click is used only to save, so it cannot activate a button or switch nodes at the same time. Working in a floating reader leaves the draft open and unsaved. For narrow screens or full-screen web views, the floating detail panel is first saved successfully before being collapsed. Switching paragraphs, selecting characters, or dragging selections within the box does not trigger a save. Clicking "Edit" again or pressing Ctrl+S also saves the changes. A connection is automatically established when the project is opened via “SetupOrRepair.cmd”. A new version is created only if editing occurs and changes are made. Pressing Esc ends the current text field; pressing Esc again discards the entire unsaved draft.

When you open the page locally and connect to the Research Helm root folder, Research Helm first saves node details and structure, project tab order, work status, confirmations and Trash status in their respective local files. It then syncs them to `helm.html`. You can keep working during the sync. If the HTML update fails, your saved node files remain intact. Reconnect to the folder or rebuild the page to bring the HTML file up to date.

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
2. **Narrow the scope.** “Deleted” is selected by default. Select "All Categories" to filter across categories by status. After specifying a category, only statuses applicable to that category are listed; if a status is not applicable, it automatically reverts to "All Statuses". You can further narrow the scope by project, local date, and keyword. The start date is inclusive and the end date is exclusive. For each task, the date filter uses the most recent update across the original request, all versions of its result records and its claim history. Keyword searches also include earlier replies. Content without recorded dates will not match date filters.
3. **Preview first.** "Preview Cleanup" lists all candidates in this batch, estimated release amounts, lost recovery capacity, and reasons for skipping. You can review page by page, click "Back" to modify conditions, or cancel, press Esc, or click outside the box to exit. Check the review declaration and click "Confirm Cleanup" to proceed. Cleanup cannot be undone via the web interface; back up important data first [backup](#file-layout). The plan is valid for ten minutes. If data or dependencies change, you must re-preview.
4. **Ask for a preview.** For example, ask the assistant to preview completed tasks containing “Data 1” in the English example. See [storage commands](OVERVIEW_ASSISTANT.md#managing-local-storage). If you request a preview, the assistant stops there. You can ask it to send the cleanup request to the browser. Only you can confirm cleanup.

**What is retained?** Tasks marked as pending, pending continuation, already claimed, currently queued, or still having batch records, as well as those still used for verifying source modifications, are skipped. When cleaning a cleanable task, the original text, result records for all revisions, claim and deletion histories are removed. Structure and details are only cleaned from earlier portions that do not affect the rest of the undo chain. Recent detail edits, confirmation logs, research submissions, and cross-project movement records are retained. Snapshots retain the initial version, current version, rollback points, and dependent versions, and only cleaned intermediate versions that have been verified to fully replay. Trash records are responsible for hiding branches or restoring projects, and these entries are preserved. Research project folders, old full packages, images, original materials, and App conversations are never cleaned.

**How to calculate?** Use the total of five categories as the denominator. For independent files, count by byte; for shared files, estimate using compact UTF-8 JSON. Task deletion history is recorded in the change log. Edited copies count actual multiple contents but are counted as a single event. Confirm that undo and redo logs are merged into corresponding entries. Move logs are recorded as historical occupancy. Trash is counted only for registration information. Web pages, original project files, images, temporary run batches, browser caches, and backups are not included. The estimated space release is calculated as the net difference in file size before and after this batch of modifications, which may differ from the system's displayed available space change.

**Reminders and Alerts.** After connection, the system checks file usage for notes, tasks, result records, claims, and snapshots. When the total reaches 1,000 files or 50 MiB, a small dot appears in the interface. When modification history alone reaches 10,000 entries or estimates 50 MiB, a single alert is shown per browser and per web path. Only alerts are issued—no automatic cleanup. After write interruption, pause all other modifications and run **SetupOrRepair.cmd** to check recovery. If a conflict recovery prompt appears, retain `local/storage-transaction/` and the current records, verify before processing, and do not manually delete files.

## Change History

Open **Change History** to review node edits, research updates, confirmations and changes to the map structure across projects. Use the project filter to narrow the list. The most recent changes appear under **Last 24 hours**. Check the affected fields and any conflicts before using **Undo** or **Redo**. An older operation must never overwrite a later edit. Undoing a confirmation returns the change to pending review.

Expand **Earlier Records** to see older changes. Check the node, project and timestamp on each card before undoing a change.

## Focusing on a Branch

Right-click a node and select **Focus on Branch**, so the map displays only that node and its subtree. Initially expand the node, preserve previously expanded child branches, and automatically adapt to the canvas; the actual ownership and order of nodes remain unchanged.

Top displays the current path; click on a parent node in the path to expand the view scope. When focused, search, tag filtering, "Expand All", and "Collapse All" apply only to the current branch; horizontal and vertical navigation and full-screen browser view remain available. Within the branch, you can still adjust hierarchy and order; the focus start point is fixed; to move outside the branch, first return to the original image.

Click **Back to Map** to restore the originally selected node, expansion state, filtering, layout orientation, zoom level, and canvas position before the first focus. Continuing to focus on lower-level nodes will not override this return view. Each project independently remembers its focus state and retains it after refresh; custom nodes must first load interaction records. Returning only restores the view; content and hierarchy adjustments saved during the focus period remain preserved.

"Collapse All" collapses the current branch to its root and its first-level sub-branches. Refreshing or reopening the project restores the focused and expanded states. When navigating to nodes outside the branch, exit focus and locate the target. When a focused node is deleted or no longer exists, return to a valid project view.

## Copying a Node Address

Right-click a node or project card, select **Copy Node Address**, copy the full hierarchical path, for example `Research Project Template / Research Example / Question 2 / Exploration 1`. The path follows the current displayed title and hierarchy, starting from the project even when focusing on a branch; unclassified nodes are displayed as `Project / Uncategorized / Node`, and the reference node copies the path of the current entry point. Here, you copy a convenient textual path for pasting; no connection to the Research Helm directory is required. When the browser does not allow automatic copying, the address is displayed and selected, and you can manually copy it with Ctrl+C.

**Associate the copied address**

For example, to add a link from B's body to A, right-click A and click **Copy Node Address**. Then right-click B, hover over or click the right arrow next to **Copy Node Address**, and select A in **Link to a Copied Node**. This adds only B → A, no further search needed. On narrow screens, click the arrow. When using keyboard, keep focus on the copy command, press Enter to copy, press → to expand, press ↑ or ↓ to select a node, press Enter to add, press ← to return.

Nodes and current paths are listed in order of most recently copied. Replicating the same entry again will move it to the top. The list only records nodes actively copied by Research Helm within this tab and does not read from the system clipboard. Nodes in the Trash are not displayed, and a node or its associated target (including shared body entries) cannot be selected. Save method see [related node](#related-nodes). If you are editing another node, complete that edit first.

## TODO List

The **TODO list** in the top-right corner aggregates all nodes explicitly marked as TODO by project. The entry displays the total count; clicking an item switches to the corresponding project and navigates to the node. The list shows the current title and hierarchy path, updating in real-time with changes to work tags, title, ownership, and Trash status. Self-created nodes are included, and shared content references are counted only once. Nodes in Trash are excluded; if the original node has been archived but the reference is still visible, navigation goes to the visible reference. An empty state is displayed when no TODOs exist. The list directly reads existing work tags and does not create separate TODO records.

## Work Markers

Right-click a node and select **Set Work Status**, or click the work status in Node Details. Choose **WORKING** (work in progress), **TODO** (action item), **OPEN** (open question) or **Clear Status**. The selection is saved immediately and the dialog closes. Nodes already marked as WORKING, TODO, or OPEN can be directly modified by clicking the tag in the map or details view. This functionality applies to both project root nodes and custom nodes.

Click **More** to expand all options in the tag description. Select multiple tags at once, then click **Save Tags**. The standard style displays tags that fit within the node width; the rest are folded into “+N” and can be expanded to view and modify. Node details show all tags. Tags such as VERIFIED selected here are saved as personal tags, while project evidence status remains separately displayed in the details. Quick settings or removal of assignments only replace the WORKING, TODO, OPEN group; other personal tags can be cleared in the “More” section.

Saving updates node borders, project tab colors, search results, filters and copied handoff instructions. Orange takes priority when a project contains both WORKING and TODO nodes. A project with only OPEN or unmarked nodes has no color bar. OPEN keeps its light tag without a TODO border. Changing a node’s work status affects only that node and does not start or stop AI tasks.

Work schedule is saved in `interactions/work-status/<NODE_ID>.json`, connected to the shared Research Helm directory; it is restored upon refresh or regenerating HTML. Scientific evidence status, research body, and structure confirmation remain unchanged. If save fails, the window is retained; if other windows have been modified, click "Reload Saved Version" first.

**Cancel scheduling** explicitly preserves unmarked selections; **Use project scheduling** restores the value following project releases. If a project release schedule later conflicts with individual selections, it will display as "Pending review," preserving the individual selection until it is reselected or project scheduling is used.

## Notes and AI Tasks

### Writing Notes

1. Open the "Overview" tab in Node Details, click the **+** to the right of "My Notes". Alternatively, right-click the node or a project card on the home page and select "Add Note".
2. Fill in the content, click “Save” or press Ctrl+S. If the button displays “Connect and Save”, select the Research Helm root directory where the current HTML file resides and authorize. After seeing “Saved locally”, you can close the window. Drafts will be retained if authorization is canceled, writing fails, or another window is detected as having been modified.
3. Click the summary of the first line to expand the full content, then click the title row to collapse it. To delete a note, right-click the entry or click 'Delete' after expanding it. After confirmation, it will be removed from the list and search results, but the original record will remain locally.

### Adding an AI Task

Right-click a node, choose “AI Tasks → Add” and enter your request. You can specify the model and reasoning effort for this task. Private notes will not be automatically submitted with the task.

Research Helm adds instructions in English to tasks and copied handoffs in both interface languages. It keeps your request, node text, file names and paths in their original language. You can ask for a reply in any language. Otherwise, the AI is instructed to follow the language of each question, even within a batch. When you use **Refine Node Details**, it follows your added instructions or, if you add none, the original node's language. Existing documents keep their language unless you ask for a change.

| Operation | Which tasks will be executed |
| --- | --- |
| Save or Ctrl+S | Save only. Submit the task later. |
| Save and Run Task | Run just this task in the project conversation |
| Save and Run in New Chat | Run just this task in a separate conversation |
| Right-click a node → AI Tasks → Run → Run Tasks | Run the eligible pending tasks on this node in order. Tasks already queued, tasks in **Resume Needed**, independent edits and child nodes are excluded. |

**Choosing reasoning effort.** The menus for **AI Tasks → Run** and **Refine Node Details** both start with **Use Global Settings** selected. The level in parentheses shows the current setting when available. Choose a level from the rows below to remember it in this browser for this workspace, action and model. Choose **Use Global Settings** again to clear that choice and follow future changes to the global setting.

Changing the selection leaves the menu open. Only **Run Tasks** or **Start Refinement** submits work. These preferences do not change the task editor or global settings. If the model or available levels change, reopen the menu and check the selection. If the service is offline, open **Connection Status** and reconnect first. Use Up and Down to move, Enter to select the focused option or button, Left to return one level and Esc to close the menu.

### Viewing Notes and Answers

- **View records for a node.** Select the Notes or AI count on the node. The AI count includes only pending tasks. To see past requests and replies, select the node and press R, or right-click it and choose **AI Tasks → Task History**. In title-only mode, use Node Details, the outline or the top bar instead of the hidden counts.
- **View new answers**. Red numbers indicate the count of newly completed answers. Clicking the number opens Completed, highlights the unread replies and marks them as read. The individual replies stay collapsed. Expanding a single item only marks that specific one. Unread status is saved in the current browser; answers already present upon first connection will not trigger notifications.
- **Position from the top**. Expand records in the top "Notes" or "AI Tasks" section, and click "Open in Node" to jump and expand the corresponding entry. The purple frame remains until clicked outside the box. The top section displays the full save time, while the node details show the time down to the minute.
- **Go back to the conversation**. When a session link is available, the **Open in Codex** link will appear between questions and answers. You can directly return to the original conversation without scrolling to the end of a long response.

Notes are saved in `data/notes/`. For AI tasks, Save stores the request in `interactions/requests/` without submitting it. You can run it later. Save and Run Task submits it to the project conversation. Save and Run in New Chat submits just this task to a separate conversation. Claims and task result records for each revision are stored in `interactions/claims/` and `interactions/results/` respectively.

If browser permissions expire, open **Connection Status** and click **Grant Access Again** for the remembered folder. A copy of the HTML file alone shows the last synchronized nodes. To view notes and task results, connect to the original directory.

For a handoff, have the next executor read [Interaction Records and Task Handoff](interactions/README.md). An active claim can be taken over only after the previous executor has stopped and you explicitly request the takeover.

## Starting the AI Web Assistant

Connect the AI service in **Connection Status**. Right-click a blank area of a project map and choose **AI Web Assistant → Start Web Assistant**. The first selection is **Use Global Settings**. You can pick a different reasoning effort before starting. This browser remembers that choice for the current workspace, page, assistant menu and model. Choose **Use Global Settings** to clear it. Opening the menu and choosing a level leave the service idle.

Each launch creates a separate Codex conversation using the current model and approval setting. The assistant receives the [local assistant guide](OVERVIEW_ASSISTANT.md), confirms readiness and waits for your question. Research Helm sends no node content, notes or task records with this introduction. Project and editing conversations stay connected.

Once the first turn finishes and the service releases that conversation, the initiating page tries to open it in Codex once. Your browser may ask for permission. If you need to open the same conversation manually, choose **Open in Codex** beside the map controls or above the list of projects. After a reload or an uncertain submission, the page can check the existing request without starting another conversation or opening the app automatically. If the assistant stops unexpectedly or the service cannot confirm a clean handoff, Research Helm shows an error and offers no link. Check Codex before starting again. Research Helm will not resend the request automatically.

## Running AI Tasks from a Node

"Save and Run Task" submits the current message to the default project conversation, preserving its context. "Save and Run in New Chat" opens an independent conversation for the current message, allowing it to run in parallel with other tasks. Each task has its own progress, approval, stop buttons, and link to the task result record. Read-only tasks within the same project can run in parallel, but writing to shared project files still requires claim coordination.

1. Double-click [SetupOrRepair.cmd](SetupOrRepair.cmd) when using the machine for the first time. The script will automatically open this page, connect to the directory, and attempt to start the AI service. The **Connection Status** in the upper-right corner separately displays directory connection and AI service status. When the web page shows the service offline later, click the purple **Start Local Service**, and follow the browser prompt to open the local launcher.
2. After service connection, set the global default model, default reasoning effort, and operation approval in the top **AI Tasks** section, which applies to all new tasks across projects without affecting currently running tasks. If you leave the model and reasoning effort unset, the local Codex defaults apply. The service supplies the available options. Approval defaults to **Ask Every Time**, which can be explicitly changed to **Review for Me**. The default project filter in Task History is set to **All Projects**, filtering pending, pending continuation, and completed records; the currently active task continues to display all projects at the top.
3. Press [Add AI Task](#adding-an-ai-task) to select the submission scope. A task-specific model and reasoning effort will not alter global settings; unsaved content and selections can be restored from draft. When the service is offline, open “View Connection Status”; after restarting the service, you can continue processing the original task. Different tasks on the same node can be submitted separately.
4. When authorization or answering questions is needed, the local service plays a single system notification sound and actively pops up an interactive card in the bottom-right corner, allowing direct approval, rejection, or reply input without first opening the task list. The sound does not rely on the browser's auto-play permission and continues to trigger even after switching web pages. The same question is not repeated when waiting, refreshing, or displayed across multiple pages; a new question will trigger a fresh reminder. Volume follows system settings, and if playback fails, a prompt appears within the card without affecting the ability to reply. The card displays the project, node, and operation instructions; when unresponded to, you can click outside the box to collapse it, with draft inputs preserved. The same question will not reappear during polling. You can reopen it in the top "Task · Pending Replies" section. New questions will reappear and, if writing fails, a local prompt appears with the option to retry—progress is preserved even after refresh. In the top **AI task** section, view progress and execution records; click **Stop Task** to terminate the current batch. Stopping clears all execution processes owned by this service, preserving already written files, while uncompleted messages remain unmarked and will not automatically restart.
5. The task window displays the current task. Full commands and responses can be viewed in “AI Tasks → Completed”. After a response arrives, a unread badge appears on the node. The web page then re-reads local tags, custom nodes, Trash, structure, and detail records. When changes occur in published summaries or registered materials, the service checks and builds HTML as needed; upon confirmation of a new version, the page automatically loads the update. If editing is in progress or an operation window is open, refresh only after saving or closing to preserve the view and saved content. Build failures are indicated in the task status, but previously saved files can still be verified.

After completing the release and build in the App's continued chat or other local operations, switch back to the Research Helm page for the connected directory. The web page will immediately verify the new version on the disk. While the page remains visible, it checks for file changes every five seconds. The page will only refresh if the released content has actually changed. Edit and operation windows continue to follow the above delay rules.

### Resuming and Deleting Tasks

- For failed, stopped or blocked tasks, go to **AI Tasks → Resume Needed** in the top bar or Node Details to open the original task and view the cause, the latest progress of service records, and the processing notes for written files. When local service disconnects, the current task at the top can still be accessed via the saved session to check progress in the App.
- Expand a task or right-click and select the **Open in Codex** link to enter the original conversation. If no session was created or an older result record lacks a session link, use **Copy Handoff Instructions**. If further actions are still required on the web interface, click **Resubmit**. If a claim is still active, check the original session before handing off the task. After sending approval or a reply via the web interface, the task status sequentially displays **Reply sent**, **Reply forwarded**, and upon Codex continuing its work, shows the current progress.
- A single AI task can be deleted by right-clicking it, or by focusing on the task and pressing Shift+F10 to open the menu. After confirmation, the task is removed from the task list and can be undone or redone in the change history. The original task text, existing result records, app conversations, and research files are preserved. Deleting a task that is currently being processed on a webpage will interrupt that batch. Undoing a deleted task restores both the task and existing result records; however, subsequent execution still requires manual submission.
- To permanently remove a local task, use [Storage Management](#storage-management) to preview the full impact and confirm personally. You can let the assistant filter by task ID.

Before submitting a new task, the page first saves the current detail and verifies the structure write-in, then passes the current node path to the service. At the start of each batch, the service re-reads the current published details and personal edits of the target node.

After a session is established for an ongoing task, the card displays the **Open in Codex** link. Once the task is completed, you can expand the corresponding record under AI Tasks → Completed and click the same entry to return to the original session. This entry is also available when task service is offline. The entry is omitted if old result records lack session information. If the browser prompts, allow opening the Codex Desktop App.

Right-click the task card to also view the current available jump entries.

The blue “Answer” panel shows the original final reply in Markdown. When you open Research Helm locally, you can follow links to local reports. Expand “Additional Records” to see any written files followed by the execution and verification notes. A shared reply appears as “Batch answer”. If a result record has no saved answer, expand “Activity Log” to see the processing notes.

Each project keeps its own conversation for ordinary tasks. Closing the page or restarting the computer preserves this link. If another client is writing to the same conversation when Research Helm tries to resume it, the service can continue in a separate conversation and save that link for later tasks. Node refinement uses its own editing session.

**Save and Run in New Chat** runs only the selected task. When the task finishes, the service releases that conversation. If the record has a link, select **Open in Codex** to continue there. The next ordinary task still uses the project conversation.

Closing the page leaves running tasks active. Reopen the page and reconnect to view, approve, answer or stop them. When all pages close, the service can release idle sessions. If a page disappears without notifying the service, its last heartbeat can count as active for up to 150 seconds. The local service can remain available without continuously calling the model.

To release the current project session without closing the page, right-click the project tab and select **Start New AI Chat**. To open the same menu with the keyboard, focus the tab and press Shift+F10. Hover over the ⓘ next to the command for details. If any AI tasks are running or queued, wait for them to finish or stop them first.

By the time you see the success message, Research Helm has closed the process for that project session. The local AI service keeps running. Your previous conversations, research files and separate node editing sessions are preserved. The command itself makes no model call. The next regular task starts a fresh conversation and reloads the project rules and current state. If you simply close and reopen the page, the next regular task can resume the previous conversation.

Once the request is saved, you can refresh the page and still receive the result. You can retry a failed request. Restarting the service does not replay old requests.

### Refining Node Details

Right-click a node and open **Refine Node Details**. Check the selected reasoning effort and choose **Start Refinement** to send the node to an independent Research Helm editor. The [editing guidelines](agents/overview-editor/AGENTS.md) keep the main findings in Research Helm and detailed derivations in the supporting materials. The existing results are presented with bold conclusion subheadings and brief body text, highlighting the research thread, core insights, and significance, as well as current progress. Only the selected node is processed, with references to the original node, without automatically handling subtrees or existing comments.

Only **Start Refinement** saves and submits the automatic request for the original node. The global approval setting still applies. If submission fails, retry from **Refine Node Details → Start Refinement**. Research Helm can reuse an unchanged pending template, including one saved by an older page. If you edited the request or added instructions, open and submit that saved task directly. If the service lacks editing support, update it before retrying.

### Approvals and Local Services

**Review for Me** uses [Native Auto-Approval](https://learn.chatgpt.com/docs/sandboxing/auto-review). The reviewer evaluates requests for permission. Work proceeds only if approved, and the task panel displays the most recent approval result and reason. Approval not granted, timeout, or cancellation does not automatically proceed; task scope, research decisions, and other issues are still for you to answer in the bottom-right corner. Auto-approval uses additional model calls. Settings do not relax existing workspace or network restrictions, nor modify global Codex configuration; it only affects the next batch of tasks and does not take over already pending operations awaiting your approval. The option is unavailable if locally unsupported or configured to be disabled; saved but expired modes will block submission and prompt reselection, without silent switching.

The machine's buttons invoke the fixed launcher via the current user's `research-atlas-share://start` protocol, with the backend using the installed and logged-in local Codex. Double-click [SetupOrRepair.cmd](SetupOrRepair.cmd) to register this instance's protocol for the current Windows user. If the AI service is offline and you want to use it, click **Start Local Service** under **Connection Status**. The program includes a built-in Windows x64 Python; during initialization, service startup, and web page updates, it is prioritized over any other Python installation or environment variable changes. To move the registered Research Helm directory, first run `.\runtime\python\python.exe -X utf8 tools/node_agent_launcher.py --unregister` in the original directory, then move it and run "SetupOrRepair.cmd" in the new directory. If the protocol is already assigned to another active instance, initialization will prompt registration failure and display the log path.

To stop a batch, open the "AI Tasks" at the top of the webpage, click "Stop Task" on the corresponding batch. After closing the webpage, reopen it and reconnect to the same Research Helm directory to still view and stop running batches. You can also check the status or stop a batch by batch number using the command line in this directory:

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

Assign work plans and evidence status separately. AI exploration does not mark a direction WORKING. Reserve OPEN for explicitly approved open research questions. Leave untested items untagged. Pending confirmation indicates a change awaiting review.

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
| `local/` | Machine operation status, program backup, and removal of previous projects (if any) |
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

Set the global default model and reasoning effort in the top "AI Tasks" section. Available options come from local services and list only GPT 6 and higher models. The default remains Codex. New settings take effect from the next batch of tasks. When switching models, reasoning effort incompatible with the new model reverts to default. You may also specify a model and reasoning effort individually for each new task.

This device's service prioritizes the Codex desktop app companion program installed for the current Windows user. After app updates, simply restart the service to reestablish connection—no system PATH modifications are required.

Global defaults are saved in `interactions/agent-settings/global.json`. Previous project setting files are retained and not automatically propagated to all projects; when no global values are set, model and strength continue to use Codex, and approval is requested each time.

## Starting Points for AI

| Task | Read first |
| --- | --- |
| Query nodes, locate tasks, operate connected web pages | [Research Helm Assistant](OVERVIEW_ASSISTANT.md) |
| Take over a task, claim it and record the task result | [Interaction Records and Task Handoff](interactions/README.md) |
| Submit research progress or organize nodes | [Research Project Guide](agents/project-template/Research-Project-Guide.md) · [Independent Editing Standards](agents/overview-editor/AGENTS.md) |
| Maintain the program or review recent changes | [Project rules](AGENTS.md) |
