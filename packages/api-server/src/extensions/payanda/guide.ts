/**
 * How an AI client marks a model for Payanda (payandalab.com/plm). Sent as the
 * MCP server's instructions and as the resource `sysml://reference/payanda`.
 * Payanda's own write logic (revision, lifecycle, envelope, evidence) stays in
 * Payanda: this text only tells the client what to write when it models.
 */
export const PAYANDA_GUIDE = `# Modeling for Payanda (plm)

Payanda reads the Systemodel projects that their owner linked to Payanda (list_projects shows \`payandaLinked: true\`). In such a project:

- **PayandaCore is a shared library.** Use it with \`private import PayandaCore::*;\`. Do not create a PayandaCore file: a project-local copy replaces the shared library.
- **A part def becomes a Payanda part (Item) only with \`@PayandaItem\`.** Mark the definitions that get a part number: things that are built, bought or delivered. Leave logical, functional and abstract definitions unmarked; Payanda still reads them as system elements.
- **Discipline (mechanical, electronic, software):** Payanda takes it only from specialization, so write it on the part def: \`:> MekanikParca\` for a mechanical part (housing, cover, bracket; also a purely mechanical assembly), \`:> ElektronikKart\` for an electronic board (the PCB assembly that gets a KiCad project), \`:> YazilimBileseni\` for a software component (firmware; mark it with \`@PayandaItem\` too and allocate it to its processor: \`allocate firmware to board.mcu;\`). Leave unspecialized: components placed on a board (MCU, display, button, LED; Payanda shows them as board components), the top-level product and any assembly that spans disciplines. There is no discipline attribute.
- **Product tree (E-BOM):** a part usage inside a marked part def is a BOM line when its type is also a marked part def.

\`\`\`sysml
package QueueCallerModel {
  private import PayandaCore::*;
  private import SI::*;
  part def Govde :> MekanikParca {
    @PayandaItem { partNumber = "PYD-482913"; revision = "A"; lifecycle = LifecycleState::draft; }
    attribute envelopeLength = 120 [mm];
  }
  part def Mcu {
    @PayandaItem { partNumber = "PYD-731004"; revision = "A"; lifecycle = LifecycleState::draft; }
  }
  part def AnaKart :> ElektronikKart {
    @PayandaItem { partNumber = "PYD-265817"; revision = "A"; lifecycle = LifecycleState::draft; }
    part mcu : Mcu;
  }
  part def Yazilim :> YazilimBileseni {
    @PayandaItem { partNumber = "PYD-918362"; revision = "A"; lifecycle = LifecycleState::draft; }
  }
  part def Cihaz {
    @PayandaItem { partNumber = "PYD-540729"; revision = "A"; lifecycle = LifecycleState::draft; }
    part govde : Govde;
    part kart : AnaKart;
    part yazilim : Yazilim;
    allocate yazilim to kart.mcu;
  }
}
\`\`\`

Rules for \`@PayandaItem\`:
- Never write a plain \`attribute partNumber\` and never invent part numbers: Payanda reads only \`@PayandaItem\`. Diagnostics with source "Payanda" flag plain partNumber attributes, a missing, malformed or duplicate part number, an untyped part usage in a \`@PayandaItem\` part def and a board component used outside its board. In a project linked to Payanda they are errors: update_file, apply_edit and create_file refuse a write that adds one, and also a write that puts in a part number Payanda did not give out (or that another project's part has) or changes an existing part's number, revision or lifecycle. Nothing is saved; the response says what to fix.
- \`partNumber\`: upper-case letters, digits and \`-\` (3–40 characters), unique across all Payanda projects. Part numbers are non-significant: they carry no product name, abbreviation or discipline. Call Payanda's MCP tool \`next_part_number\` once for each new part; it gives \`PYD\` and six random digits (e.g. \`PYD-482913\`). Never change or reuse an existing part number, even an older one that has letters in it (\`PYD-QUE-0001\`): a new number is a new part, and a part keeps its number when it moves to another place in the product tree.
- \`revision\` and \`lifecycle\`: write \`revision = "A"; lifecycle = LifecycleState::draft;\` when you add the mark, and do not edit them afterwards. Payanda plm owns them and changes them through an engineering change order (MDE).
- After a write, \`get_diagnostics\` shows whether the model is valid; Payanda reads a project only when all its files parse.
- **Structural tools do this for you:** \`add_part\` (a part usage, optionally with a new part def marked with \`@PayandaItem\`), \`mark_payanda_item\` (mark an existing part def), \`move_part\` (move a part in the product tree; it keeps its number), \`allocate_function\` (\`perform action\` + \`allocate\`), \`rename_element\` (a new name in the declaration and in every reference; the part number stays), \`set_level\` (\`@Kademe\`), \`add_verification_case\` (subject, verified requirements and criteria; no result) and \`remove_part\` (a draft part nothing else refers to; a released part leaves the product through an MDE in Payanda plm). They take the part number from Payanda in your name, add the import and change only the lines needed. Prefer them to editing text for these changes.

## Decomposition (system → subsystem → component)

Split a system the way it will be verified: every part def in the product tree is a sub-product that can be built and verified on its own.
- **Levels:** system of systems → system → subsystem → component, nested and repeatable (a system of systems is made of independently operating systems). Optionally tag a part def with its level: \`@Kademe { tur = KademeTuru::altSistem; }\` (\`sistemlerSistemi\`, \`sistem\`, \`altSistem\`, \`bilesen\`). Without a tag Payanda infers the level from depth.
- **Subsystems are functional:** group children by the function they deliver together, not by discipline; a subsystem may hold mechanical, electronic and software parts.
- **Manageable splits:** aim for 7 ± 2 children per part def. Payanda warns above 9 and notes 1–2 (fold a single child into its parent or split further). Keep siblings of similar complexity (similar number of components below them).
- **Mechanisms:** a moving mechanical part or assembly specializes \`Mekanizma\` (\`part def Mafsal :> Mekanizma\`); its discipline is mechanical.
- **Interfaces:** connect children through ports (\`port\`, \`connect a.p to b.q;\` or \`interface\`); Payanda draws an N2 matrix of the children of each part def from these connections.
- **Behavior at every level:** give each level its own behavior (\`exhibit state\`, \`perform action\`); Payanda shows whether each level has one.
- **Verification at every level:** write a verification case whose subject is the part def, for components, subsystems and the system. A level is ready for integration when all its children are verified. Record the method on the evidence: \`@Evidence { … method = DogrulamaYontemi::test; }\` (\`muayene\` inspection, \`analiz\` analysis, \`gosterim\` demonstration, \`test\`).
- These are recommendations: Payanda reports them (plm "Ayrıştırma", MCP \`get_decomposition\`) as warnings and never blocks a write.

## Architecture levels (functional → logical → physical)

A system matures through three levels, and Payanda follows the trace between them:
- **Functional** — what the system does: requirements and functions (\`perform action f : F;\` in the system part def, \`action def F;\`), states and modes.
- **Logical** — the technology-independent solution: part defs that carry no part number and are tagged \`@ArchitectureLevel { level = ArchitectureLevelKind::logical; }\`.
- **Physical** — the real parts: part defs with \`@PayandaItem\` (built, bought or delivered; untagged ones count as physical). \`ArchitectureLevelKind::functional\` exists too, for a part def that only carries functions.
- **Levels are linked by allocation, never by renaming.** Allocate each function to a logical element, each logical element to the physical part that realizes it (\`allocate <logical usage path> to <physical usage path>;\`, many to many). Moving to the next level adds new elements and allocations; the earlier level stays. Use \`allocate_function\` for functions.
- **A part number is born only at the physical level** (the make / buy / reuse decision). Never put \`@PayandaItem\` on a logical element.
- Layout: one model, one package per level. A small project may skip the logical level and allocate functions straight to physical parts; Payanda notes it.
- Payanda shows the trace and its gaps (plm "Mimari seviyeler", MCP \`get_architecture_levels\`) as warnings and never blocks a write.

## Process: always ask what is next

Payanda steers the work; you do the next step, not the whole plan.
1. Call Payanda's MCP tool \`get_next_steps\` (project id from \`get_status\` → projects) before you write and after every write. Do only the first step it returns. Do not plan several steps ahead and do not batch them.
2. After the write run \`get_diagnostics\`, then \`get_next_steps\` again, passing the \`commitId\` the write returned as \`min_commit\`. Payanda's read tools take it: while Payanda has not read that commit yet they answer \`ready: false\` instead of the old report. Wait about 10 seconds and ask again with the same value; with \`retry: false\` the commit could not be read, so fix the model first. Do not act on a report before it is ready. Each step names the tools to use (\`tools\`), why it is needed and how.
3. If a step has \`ask_user\`, ask the user that question first and wait. Never guess what the system does, which part realizes which element or what a part is.
4. Steps marked \`human_only\` (approving or applying an MDE, deciding a suspect link) belong to the user in plm: say what is left for them, do not claim to do it.
5. Process rules are warnings and next steps, not locks. Only hard rules refuse a write: syntax errors, an invalid or not issued part number, a changed part number, revision or lifecycle, a board component used outside its board.`;

/**
 * The rule in one paragraph, appended to the descriptions of the write tools
 * (update_file, apply_edit, create_file): some clients (Gemini web,
 * 2026-12-16) never read the server instructions or the resources.
 */
export const PAYANDA_WRITE_HINT = ' Payanda (projects with payandaLinked: true in list_projects): a part def is a Payanda part only with '
  + '`@PayandaItem { partNumber = "PYD-482913"; revision = "A"; lifecycle = LifecycleState::draft; }` inside it '
  + '(add `private import PayandaCore::*;` to the package; PayandaCore is a shared library, never create it). '
  + 'Take each part number from Payanda\'s MCP tool next_part_number (non-significant: PYD + six random digits, one call per new part); never invent one, never write a plain '
  + '`attribute partNumber`, never change an existing part number (it stays when the part moves in the tree), and never edit revision or lifecycle afterwards (Payanda owns them). '
  + 'A part usage is a product-tree line only when it is typed by such a part def (`part govde : Govde;`). '
  + 'Discipline comes only from specialization: `:> MekanikParca` (mechanical part), `:> ElektronikKart` '
  + '(electronic board), `:> YazilimBileseni` (software, allocated to its processor); components on a board, '
  + 'the top-level product and mixed assemblies stay unspecialized. '
  + 'Decompose as verifiable sub-products (system → subsystem → component, 7 ± 2 children each, optional '
  + '`@Kademe { tur = KademeTuru::altSistem; }`, moving mechanics `:> Mekanizma`), with behavior and a verification case at every level. '
  + 'Diagnostics with source "Payanda" flag what Payanda cannot read; in a linked project they are errors and a write that adds one is refused. '
  + 'A board component (MCU, display, button) stays only in its board: refer to it as kart.mcu elsewhere. '
  + 'Levels (functional, logical, physical) are linked by allocation, never by renaming; a part number exists only at the physical level. '
  + 'Before and after every write call Payanda\'s get_next_steps and do only its first step; ask the user when a step has ask_user instead of guessing. Process steps are warnings, never locks. '
  + 'The tools add_part and mark_payanda_item write the mark and take the number from Payanda for you. Full guide: resource sysml://reference/payanda.';
