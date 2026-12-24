# New Project Rules Template

## Using This Template (Remove This Section After Customization)

- Keep reusable project rules here. Keep individual project status, inventories and configuration in their respective projects.
- Copy the template to the new project root as `AGENTS.md`. Specify the project goal, scope, sources, directory layout and checks. Verify paths and assumptions before using them. Do not carry over findings, file inventories or access settings from a different project.
- Remove this introductory section from the project copy and use a project-specific heading. Keep this section in the original template.

The creator installs the [project guide](Research-Project-Guide.md) and resolves the [editing guide](<../overview-editor/AGENTS.md>) relative to the project.

<!-- project-rules-start -->
## Scope and Evidence

Respect the user’s authorization and private notes. Do not overwrite personal edits or pending work. For submitted tasks verify the revision and claim before acting. Only one write claim can be active per project.

- Use the reply language the user explicitly requests. Otherwise, reply in the language of the user's current message. For a batch, apply this rule to each request. When editing an existing document, preserve its language unless the user requests a change. The interface language and the language of these instructions do not determine the reply language.

- Use the current request and existing context to decide whether the task continues earlier research or depends on prior findings. Load the relevant state only then. Handle ordinary questions, independent file operations and minor changes to general rules directly when they leave the research state unchanged. In those cases, skip project records and the Research Helm build.
- Before substantive work, confirm the project goal, task scope and authoritative materials. Read the project status first, then follow its references as needed.
- Distinguish current materials from historical versions and exploratory drafts. Before relying on previous findings, calculations or external sources, check definitions, assumptions, versions and scope. A file date alone cannot verify content.
- Change only what the task requires. Preserve existing user edits. Citing another project does not authorize changes to its files.
- Commit or push Git changes only at the user’s explicit request.

For a registered summary, edit the file the registry points to and leave the registry unchanged. Use one publication route per change. Keep personal edits and later work intact when reviewing or undoing a change. Confirming a change leaves TODO in place. Leave untested items untagged. A pending review indicates a change, independent of scientific status. Use QUESTIONED only for a specific unresolved challenge to an existing conclusion, interpretation or piece of evidence. Identify the concern and what evidence to check.

## Research Evidence and Verification

- Before conducting scientific computations, modifying research code, verifying results, or maintaining research state, comply with the scientific computing guidelines in the work environment.
- Clearly distinguish between analytical conclusions, numerical evidence, approximations, speculations, and AI exploration. Exploratory findings may appear in formal work if clearly identified as exploratory. Do not present them as verified conclusions without an independent derivation or appropriate validation.
- Before using a formula, a fit or a previous result, check variable definitions, normalization, assumptions and domain. Limit claims to the evidence.
- Match the checks to the change. Verify assumptions and key steps in derivations, check residuals and convergence for numerical work, and cross-check independently where feasible. Editing documentation alone does not revalidate a scientific result.

## Writing and Presentation

- Formal research drafts must provide definitions, derivations, and boundaries necessary for readers to understand the conclusions, and must not replace essential explanations with internal note links.
- Keep terminology, symbols, and normalization consistent across Markdown, TeX, and other outputs within the same project; cite all referenced content, and clearly distinguish assistant explanations from source conclusions.

## Working Files

Keep temporary files in the project's designated working directory. Keep research scripts, materials, results and verification records with the project. Use the Research Helm folder for application work only.

## Project Summaries

- Each ongoing project maintains its own current state and process records, independently of whether it is connected to external aggregation or navigation. Begin actual work by first reading the existing state entry, then read the materials required for the current task.
- Reuse the existing memory directory of this project; establish `project-memory/STATE.md` and `project-memory/DISCUSSION_LOG.md` when conventions are missing and persistent recording is required. Initialize based on actual materials, mark as unknown if not available, and do not create duplicate copies.
- STATE: Summarize objectives, effective outcomes, evidence boundaries, open questions, next steps, and original document indexing; DISCUSSION_LOG: Append key decisions, AI explorations, and failed paths by date. Retain detailed research content as is; AGENTS: Specify only paths and maintenance responsibilities.
- The agent responsible for the research task maintains records based on discussions and outcomes; clear research decisions, scope narrowing, significant failures, or new obstacles are also considered progress and are not judged by whether code has been executed. When tasks are concluded or handed over, update the changed sections in a consolidated manner; important decisions must be documented promptly. Do not record "no changes" or refresh the date when there are no lasting changes. Old conclusions and historical processes must not be treated as current status without verification.
- Update Current Progress only when there are substantive changes to issues, conclusions, obstacles, or next steps; the process log records only key turning points and their evidence. Research Helm can consolidate historical summaries from the same phase, preserving the original process and evidence boundaries without logging every message or tool call. Reuse previously read context for the same task; only verify necessary parts when taking over, switching projects, or when relevant files change, without repeatedly loading full context.
- If the project is registered with Research Helm, follow the incremental publication procedure in the [Research Project Guide](Research-Project-Guide.md). Check only the affected nodes and sources. Preserve unchanged records and nodes. Maintaining rules alone does not trigger an update to the research state simply because the rules reside in a research directory.
- The research agent remains responsible for project records and Research Helm updates. When wrapping up a batch of substantive changes to node text, ask a Research Helm editor agent working in a separate context to review the affected nodes according to the [Research Helm Editing Standards](<../overview-editor/AGENTS.md>). The research agent checks the main findings, evidence type and sources before publishing the revisions together. Treat node details as the main text of a paper and the supporting materials as its appendices. Prioritize a clear, readable overview of the research. Use headings that state the main findings and leave technical details in the supporting materials. Edit only affected nodes. Skip this step if the text has not changed and do not repeat it every turn. If delegation is unavailable, review the text yourself using the same rules and say so. The complete workflow and fields are detailed in the navigation specification; when project-specific adaptations are made, verify the position of this link.
- Record distinctions for `[VERIFIED]` (validated within specified scope), `[LOCKED]` (established decisions or constraints), `[WORKING]` (in progress), `[OPEN]` (pending), `[INVALIDATED]` (rejected), `[CONFLICT]` (conflicting evidence), and `[UNKNOWN]` (unclear). A determined decision does not equal a scientifically validated conclusion.
- When specializing a project, specify the actual status entry point and maintenance responsibilities in AGENTS; if integrating with external navigation, additionally add the applicable release rules and location for this project.
- Before adding an OPEN tag to a Research Helm node or item, describe the specific node and open question and obtain explicit confirmation. Never tag a question automatically just because it is unresolved, unstudied or exploratory. If the user has already specified this tag, do not ask again. Until confirmed, keep the question as ordinary text. See the [Research Project Guide](Research-Project-Guide.md) for the full rules. Internal records of unresolved issues do not authorize tags.

## Mathematical Notation

- When writing or editing Markdown documents, use `$...$` for inline formulas and `$$...$$` for block formulas.
- Use `\lvert x\rvert` for absolute values in Markdown tables to avoid disrupting the table structure with raw vertical bars.
- In dialogue responses, inline formulas use `\(...\)` to ensure proper interface rendering.
