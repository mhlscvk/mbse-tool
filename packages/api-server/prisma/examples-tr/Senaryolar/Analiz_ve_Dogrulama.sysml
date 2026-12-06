package AnalizVeDogrulama {
  private import ScalarValues::*;
  private import ISQ::*;

  part def Arac {
    attribute kutle : Real;
  }

  requirement def KutleGereksinimi {
    attribute istenenKutle : Real;
    attribute mevcutKutle : Real;
  }

  requirement aracKutleGer : KutleGereksinimi {
    doc /* Arac kutle shall not exceed 2000 kg. */
    attribute :>> istenenKutle = 2000.0;
  }

  part arac : Arac;

  analysis def YakitEkonomisiAnalizi {
    doc /* TahminEt the yakit ekonomi of the arac. */
    subject arac : Arac;
    in attribute scenario : String;
  }

  analysis fuelEconomyAnalysis : YakitEkonomisiAnalizi {
    doc /* Hesapla yakit ekonomi for the given scenario. */
  }

  verification def KutleTesti {
    doc /* Verify the arac kutle meets the requirement. */
    subject arac : Arac;
  }

  verification kutleTesti : KutleTesti {
    doc /* Tart the arac and evaluate pass or fail. */
    objective {
      verify aracKutleGer;
    }
    action araciTart;
    action gectiKaldiyiDegerlendir;
    first start then araciTart;
    first araciTart then gectiKaldiyiDegerlendir;
    first gectiKaldiyiDegerlendir then done;
  }

  satisfy aracKutleGer by arac;
}