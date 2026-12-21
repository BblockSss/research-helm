**English** | [简体中文](README.zh-CN.md)

# Research Helm · 科研舰桥

*I once thought I would live out my life in a quiet stretch of history. The sun and moon would pass over us all as they always had, as far out of reach as the future I imagined. For any one of us, the daylight before dusk is eternity. I would gaze up at that same unbroken blue and die before the stars glimmered through. Not until a single star appeared did I see with my own eyes the still sky begin to turn.*

*Life is short. I have to decide what matters most to me and how to spend my time and energy. I do research because I want to understand myself and the world more deeply. AI now touches all our lives. I find that genuinely exciting. One upside is that I could use the time AI saves me to see and do more in a single lifetime. If research is a journey, AI is a fast boat. It can take me farther and show me places I’d otherwise miss. But I can only take in so much at once. When I get caught up in the view in front of me, I lose track of the places I meant to revisit. I realized I needed a map.*

## Project Overview

Research Helm is a local tool designed to support scientific research. It helps you organize your research by bringing the key ideas and findings from your projects together in a mind map.

Have you run into either of these problems in your research?

- Years of research have left you with a wealth of materials and results, and AI can suggest many new leads in a short time. With so much information to take in, it’s easy to get caught up in the details and gradually lose sight of the main thread of your research. When you return to a line of inquiry after some time away, you may struggle to remember which questions you were pursuing and how far you’d gotten with each one.
- When you use AI in your research, starting a new conversation or handing a task over to another AI assistant often means explaining the background and sharing the relevant materials all over again. Later, when you want to organize and review your recent work, you have to sift through document after document to find out what the AI concluded and what evidence supports those conclusions.

I thought that building my own mind map might help me organize my thoughts and keep the main thread of my research in view. It might also make it easier to review progress on any line of inquiry whenever I needed to, or even to move several research projects forward at once.
Each node on the map can hold your research notes and the sources you drew on. An AI assistant can use that information to understand the context of a task and summarize new findings and the supporting evidence in the relevant nodes.

I started Research Helm to put these ideas into practice.

The screenshot below shows the main Research Helm interface. On the left is a mind map of the example project. The panel on the right shows details of the selected node, including findings to date and an index of relevant materials.

![Research Helm mind map and node details](research-helm/assets/guide/en/research-template.png)

## Key Features

**The big picture**

- **Coarse-graining.** Both advances in AI and the work you accumulate over years of research can dramatically increase the amount of information you need to process. The mind map’s hierarchy helps you decide which details matter for the questions you care about and summarize the key points at each level. You can view the entire project or focus on a single branch, keeping the main thread of your research in sight as you work on specific problems.
- **A record of your thinking.** The mind map captures how you think about your research questions. Its branching structure and the details of each node trace how your ideas took shape and how your research deepened over time. After a break, you can retrace your thinking and pick up where you left off.
- **Organizing research materials.** Research Helm uses research questions as an index, linking papers, derivations, and data to the corresponding nodes on the map. This arrangement mirrors how we think, making it easier to find materials by following a line of inquiry.

**AI tasks**

- **Passing on context.** When you assign a task from a node, Research Helm automatically includes information about the node and an index of relevant materials. You spend less time and effort repeating background information or handing tasks over to another AI assistant.
- **AI summaries.** When working on a research project or exploring a new idea, the AI assistant follows the guidelines in the project’s [`AGENTS.md`](example-project-en/AGENTS.md) file. It first updates the project’s research records, then summarizes important developments in the corresponding nodes in Research Helm.
- **Notepad.** When inspiration strikes, you can jot down an idea on the relevant node and save it for later or ask AI to explore it right away. When the task is complete, a red dot on the node reminds you to come back, read the answer, and ask follow-up questions.

## Quick Start

**Requirements**  
Research Helm requires a version of Windows that can run x64 applications. You can view nodes in a browser without granting file access. To create or edit nodes and save notes or AI tasks, grant the browser read and write access to the local Research Helm folder. To run AI tasks, install and sign in to either the Codex desktop app or Codex CLI. Codex is the only AI platform currently supported. To adapt Research Helm to another operating system or AI platform, see [item 4 under AI Assistance](#ai-adaptation). Research Helm is free and open source. Any AI charges depend on the model you use and how it is billed.

1. **Download and package contents.** Download the full Research Helm package from the [latest release](https://github.com/BblockSss/research-helm/releases/latest). After extracting it, you’ll find three folders and two README files, one in English and one in Chinese. `research-helm/` contains the application. `example-project-zh/` and `example-project-en/` contain the Chinese and English example projects, respectively. Open the `research-helm/` folder. The `helm.html` file opens the Research Helm interface.
2. **Launch Research Helm.** The first time you use Research Helm, double-click `research-helm/SetupOrRepair.cmd`. It opens `helm.html` in your browser, connects to the current Research Helm folder, and tries to connect to Codex on your computer. After that, you can open `helm.html` directly. To switch between English and Simplified Chinese, go to **Personalization → Language**. Select **Connection Status** in the upper right to check the folder and AI service connections. Connecting to the folder lets you see each node’s locally saved notes, AI tasks, and replies. To edit content, grant the browser read and write access to that folder. AI features require a connection to the AI service. If you run into connection problems, see [AI Assistance](#ai-assistance) for ways to have AI help you diagnose and fix them.
   <br><img src="research-helm/assets/guide/en/connection-status.png" alt="Local files and the local AI service are connected" width="386">

3. **Open or create a project.** On the home page, click the **Research Project Template** card to open the English example or the other project card to open the Chinese example. You can edit either example without affecting the other. Each includes a feature tour and a research example. To start your own, select **＋** at the far right of the project bar, enter a name, and select **Create Project**.
4. **Create a node.** Right-click an empty area of the mind map, select **New Node**, enter a title, and select **Create Node**.
5. **Edit node details.** Select **Edit** at the top of the node details pane on the right. Right-click in the body text editor to **Add a Citation**, **Insert an Image**, or **Insert an Equation**. Click a blank area outside the details pane or press Ctrl+S to save.
6. **Submit an AI task (optional).** Right-click a node and select **AI Tasks → Add**. Keep the default conversation, or use **Target Conversation** to select an existing conversation or start a new one. Enter your question and select **Save and Send**. When the task finishes, a red dot appears in the upper-right corner of the node. Select the dot to jump to the corresponding entry in the **AI Tasks** tab of the details pane. Expand the entry to read the answer.
   <br><img src="research-helm/assets/guide/en/ai-task-unread.png" alt="A red badge indicates three unread AI replies" width="260">
7. **Create a child node.** Right-click a node, select **New Subbranch**, enter a title, and select **Create Subbranch**.
8. **Reorganize the map.** Drag nodes to reorder them or move them to a different level in the hierarchy.

## AI Assistance

- **Get help with Research Helm.** Ask your AI assistant to read the [user guide](research-helm/User-Guide.md) so it can answer questions about setup and everyday use.
- **Work with an AI assistant in the browser.** Right-click a blank area of the mind map and choose **AI Web Assistant → Start Web Assistant**. The assistant will first read the [web assistant guide](research-helm/OVERVIEW_ASSISTANT.md). You can then ask it in the Codex app to help you use the page, for example by checking your to-do list, locating a node, or jumping to specific content. If the chat doesn’t open automatically, click **Open in Codex**.
- **Organize your existing research.** Ask your AI assistant to read the [user guide](research-helm/User-Guide.md) and the [research project navigation guidelines](research-helm/agents/project-template/Research-Project-Guide.md), then create a first draft of a mind map in Research Helm based on your existing work.
- <a name="ai-adaptation"></a>**Adapt Research Helm to your environment.** If you want to use Research Helm on Linux or macOS or connect it to another AI platform, ask your AI coding assistant to review the [user guide](research-helm/User-Guide.md), suggest changes to the source code, and help you implement and test them in your environment. You can also ask it to develop new features.

## Project Structure

As the diagram shows, Research Helm and your research projects are largely independent. In Research Helm, you can create and edit nodes to organize research questions into a hierarchy. Record key findings in the node details, link to files in the research project, and use numbered citations to refer to papers, derivations, code, and raw data.

AI can help keep the map up to date as your research progresses. Following the instructions in each project’s `AGENTS.md`, the AI assistant working on that project first updates the research records in `project-memory/`. It then summarizes key developments in the corresponding Research Helm nodes and links to the supporting materials.

![Research projects contribute updates to Research Helm. Nodes link back to the supporting materials in each project.](research-helm/assets/guide/en/project-summary-flow.svg)

The main files and folders are listed below.

**Research Helm ([`research-helm/`](research-helm/))**

- [`helm.html`](research-helm/helm.html) opens the web interface.
- [`data/`](research-helm/data/) stores the project list, node snapshots, notes, and images.
- [`interactions/`](research-helm/interactions/) stores node edits, AI tasks, and replies.

**Example projects (`example-project-en/` and `example-project-zh/`)**

- [`AGENTS.md`](example-project-en/AGENTS.md) defines the project’s working conventions.
- [`project-memory/`](example-project-en/project-memory/) holds the current research status, discussion notes, and interim findings.
- **Research materials** include papers, derivations, code, and raw data.

## Risks and Backups

AI generated all the implementation code for Research Helm. I oversaw the file structure and the core logic.

**Risks**  
Research Helm and your research projects are largely independent. Under normal circumstances, removing a project, deleting a node, or removing a reference in Research Helm leaves the original research materials intact. Using AI carelessly can still lead to accidental changes or deletions.

**Personal data and backups**  
Research Helm stores its core data in local files. Regular backups can greatly reduce the risk of data loss. I recommend backing up the following folders.

- [`research-helm/data/`](research-helm/data/) contains the project list and paths, confirmed node snapshots, notes, images, and information used to track linked files.
- [`research-helm/interactions/`](research-helm/interactions/) contains new nodes, text edits, changes to the hierarchy and node order, work status markers, AI tasks, and replies.
- **Your research project folders** contain project instructions, research records, data, and other materials.

## Author and Acknowledgments

**Author** Ze Sun  
**Affiliation** Ningbo University  
**Email** <sunze23@mails.ucas.ac.cn>  
**Acknowledgments** I thank Professor Song He’s research group for supporting the development of Research Helm and Guoyang Chen for helpful discussions.

## License

[MIT](LICENSE) covers the original Research Helm code. Bundled dependencies keep their own licenses. See [third-party notices](research-helm/src/vendor/THIRD-PARTY-NOTICES.txt).
