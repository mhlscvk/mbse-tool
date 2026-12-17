/**
 * How an AI client marks a model for Payanda (plm.payandalab.com). Sent as the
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
    @PayandaItem { partNumber = "QC-GVD-0001"; revision = "A"; lifecycle = LifecycleState::draft; }
    attribute envelopeLength = 120 [mm];
  }
  part def Mcu {
    @PayandaItem { partNumber = "QC-MCU-0001"; revision = "A"; lifecycle = LifecycleState::draft; }
  }
  part def AnaKart :> ElektronikKart {
    @PayandaItem { partNumber = "QC-KRT-0001"; revision = "A"; lifecycle = LifecycleState::draft; }
    part mcu : Mcu;
  }
  part def Yazilim :> YazilimBileseni {
    @PayandaItem { partNumber = "QC-YZL-0001"; revision = "A"; lifecycle = LifecycleState::draft; }
  }
  part def Cihaz {
    @PayandaItem { partNumber = "QC-CHZ-0001"; revision = "A"; lifecycle = LifecycleState::draft; }
    part govde : Govde;
    part kart : AnaKart;
    part yazilim : Yazilim;
    allocate yazilim to kart.mcu;
  }
}
\`\`\`

Rules for \`@PayandaItem\`:
- Never write a plain \`attribute partNumber\` and never invent part numbers: Payanda reads only \`@PayandaItem\`. Diagnostics with source "Payanda" flag plain partNumber attributes, a missing, malformed or duplicate part number.
- \`partNumber\`: upper-case letters, digits and \`-\` (3–40 characters), unique across all Payanda projects. Payanda's MCP tool \`next_part_number\` gives a free one. Never change or reuse an existing part number: a new number is a new part.
- \`revision\` and \`lifecycle\`: write \`revision = "A"; lifecycle = LifecycleState::draft;\` when you add the mark, and do not edit them afterwards. Payanda plm owns them and changes them through an engineering change order (MDE).
- After a write, \`get_diagnostics\` shows whether the model is valid; Payanda reads a project only when all its files parse.

## Decomposition (system → subsystem → component)

Split a system the way it will be verified: every part def in the product tree is a sub-product that can be built and verified on its own.
- **Levels:** system of systems → system → subsystem → component, nested and repeatable (a system of systems is made of independently operating systems). Optionally tag a part def with its level: \`@Kademe { tur = KademeTuru::altSistem; }\` (\`sistemlerSistemi\`, \`sistem\`, \`altSistem\`, \`bilesen\`). Without a tag Payanda infers the level from depth.
- **Subsystems are functional:** group children by the function they deliver together, not by discipline; a subsystem may hold mechanical, electronic and software parts.
- **Manageable splits:** aim for 7 ± 2 children per part def. Payanda warns above 9 and notes 1–2 (fold a single child into its parent or split further). Keep siblings of similar complexity (similar number of components below them).
- **Mechanisms:** a moving mechanical part or assembly specializes \`Mekanizma\` (\`part def Mafsal :> Mekanizma\`); its discipline is mechanical.
- **Interfaces:** connect children through ports (\`port\`, \`connect a.p to b.q;\` or \`interface\`); Payanda draws an N2 matrix of the children of each part def from these connections.
- **Behavior at every level:** give each level its own behavior (\`exhibit state\`, \`perform action\`); Payanda shows whether each level has one.
- **Verification at every level:** write a verification case whose subject is the part def, for components, subsystems and the system. A level is ready for integration when all its children are verified. Record the method on the evidence: \`@Evidence { … method = DogrulamaYontemi::test; }\` (\`muayene\` inspection, \`analiz\` analysis, \`gosterim\` demonstration, \`test\`).
- These are recommendations: Payanda reports them (plm "Ayrıştırma", MCP \`get_decomposition\`) as warnings and never blocks a write.`;

/**
 * The rule in one paragraph, appended to the descriptions of the write tools
 * (update_file, apply_edit, create_file): some clients (Gemini web,
 * 2026-12-16) never read the server instructions or the resources.
 */
export const PAYANDA_WRITE_HINT = ' Payanda (projects with payandaLinked: true in list_projects): a part def is a Payanda part only with '
  + '`@PayandaItem { partNumber = "QC-GVD-0001"; revision = "A"; lifecycle = LifecycleState::draft; }` inside it '
  + '(add `private import PayandaCore::*;` to the package; PayandaCore is a shared library, never create it). '
  + 'Take each part number from Payanda\'s MCP tool next_part_number; never invent one, never write a plain '
  + '`attribute partNumber`, and never edit revision or lifecycle afterwards (Payanda owns them). '
  + 'A part usage is a product-tree line only when it is typed by such a part def (`part govde : Govde;`). '
  + 'Discipline comes only from specialization: `:> MekanikParca` (mechanical part), `:> ElektronikKart` '
  + '(electronic board), `:> YazilimBileseni` (software, allocated to its processor); components on a board, '
  + 'the top-level product and mixed assemblies stay unspecialized. '
  + 'Decompose as verifiable sub-products (system → subsystem → component, 7 ± 2 children each, optional '
  + '`@Kademe { tur = KademeTuru::altSistem; }`, moving mechanics `:> Mekanizma`), with behavior and a verification case at every level. '
  + 'Diagnostics with source "Payanda" flag what Payanda cannot read. Full guide: resource sysml://reference/payanda.';
