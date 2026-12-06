package GorunumlerGelismis {
    private import ScalarValues::*;

    part def Arac;
    part def Motor;

    part arac : Arac {
        part motor : Motor;
    }

    /* Viewpoint definition */
    viewpoint def GuvenlikBakisAcisi {
        doc /* Odakla acik guvenlik-related elements and their relationships. */

        subject arac : Arac;
        stakeholder guvenlikMuhendisi;
    }

    viewpoint def YapiBakisAcisi {
        doc /* Goster system decomposition and part hiyerarsi. */
    }

    /* Rendering definition */
    rendering def AgacGorselle;
    rendering def TabloGorselle;

    /* View definitions with render */
    view def ParcalarAgaciGorunumu {
        render rendering asTree : AgacGorselle;
    }

    view def GuvenlikGorunumu {
        render rendering asTable : TabloGorselle;
    }

    /* View usages: what a view shows is exposed on the usage */
    view partsTree : ParcalarAgaciGorunumu {
        expose GorunumlerGelismis::*;
    }

    view guvenlikGorunumu : GuvenlikGorunumu {
        expose GorunumlerGelismis::Arac;
        expose GorunumlerGelismis::Motor;
    }

    /* Viewpoint usage */
    viewpoint guvenlikBA : GuvenlikBakisAcisi;

    /* Rendering usage */
    rendering agacGorselle : AgacGorselle;

    /* Concern usage */
    concern def GuvenirlikIlgisi {
        doc /* Ensure system bilesenler meet guvenirlik targets. */
    }

    concern guvenirlikKontrol : GuvenirlikIlgisi;

    /* Metadata usage */
    metadata def Approval {
        attribute onaylandi : Boolean;
        attribute onaylayan : String;
    }

    metadata onayDurumu : Approval;
}
