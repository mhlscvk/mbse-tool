package ViewsAdvanced {
    private import ScalarValues::*;

    part def Vehicle;
    part def Engine;

    part vehicle : Vehicle {
        part engine : Engine;
    }

    /* Viewpoint definition */
    viewpoint def SafetyViewpoint {
        doc /* Focus on safety-related elements and their relationships. */

        subject vehicle : Vehicle;
        stakeholder safetyEngineer;
    }

    viewpoint def StructureViewpoint {
        doc /* Show system decomposition and part hierarchy. */
    }

    /* Rendering definition */
    rendering def TreeRendering;
    rendering def TableRendering;

    /* View definitions with render */
    view def PartsTreeView {
        render rendering asTree : TreeRendering;
    }

    view def SafetyView {
        render rendering asTable : TableRendering;
    }

    /* View usages: what a view shows is exposed on the usage */
    view partsTree : PartsTreeView {
        expose ViewsAdvanced::*;
    }

    view safetyView : SafetyView {
        expose ViewsAdvanced::Vehicle;
        expose ViewsAdvanced::Engine;
    }

    /* Viewpoint usage */
    viewpoint safetyVP : SafetyViewpoint;

    /* Rendering usage */
    rendering treeRender : TreeRendering;

    /* Concern usage */
    concern def ReliabilityConcern {
        doc /* Ensure system components meet reliability targets. */
    }

    concern reliabilityCheck : ReliabilityConcern;

    /* Metadata usage */
    metadata def Approval {
        attribute approved : Boolean;
        attribute approver : String;
    }

    metadata approvalStatus : Approval;
}
