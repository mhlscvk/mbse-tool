package OgelerVePortlar {
  private import ScalarValues::*;
  private import ISQ::*;

  item def Yakit {
    attribute yakitKutlesi : Real;
  }

  item def YakitKomutu {
    attribute gazSeviyesi : Real;
  }

  item def AtesleKomutu {
    attribute atesleAcKapat : String;
  }

  port def YakitPortu {
    out item yakit : Yakit;
  }

  port def YakitKomutPortu {
    in item yakitKomut : YakitKomutu;
  }

  port def AtesleKomutPortu {
    in item atesleKomut : AtesleKomutu;
  }

  port def CekisGucPortu {
    out attribute motorTorku : TorqueValue;
  }

  interface def YakitArayuzu {
    end port yakitCikisPortu : YakitPortu;
    end port yakitGirisPortu : ~YakitPortu;
  }
}