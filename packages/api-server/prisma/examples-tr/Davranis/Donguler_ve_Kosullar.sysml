package DonglerVeKosullar {
    private import ScalarValues::*;

    attribute def Sicaklik;
    attribute def Basinc;
    part def Algilayici;

    action def IzlemeSistemi {
        in attribute esik : Sicaklik;
        in ref part algilayiciDizisi : Algilayici[*];
        attribute kararliMi : Boolean;
        attribute mevcutSicaklik : Sicaklik;

        /* Conditional action: kontrol algilayici okuma */
        action sicaklikKontrol {
            out attribute okuma : Sicaklik;
        }

        /* While loop: keep monitoring until stable */
        action izlemeDongusu while not kararliMi {
            action algilayiciOku;
            action okumayiDegerlendir;
            first algilayiciOku then okumayiDegerlendir;
        }

        /* For loop: iterate over algilayici array */
        action tumunuKalibreEt for algilayici : Algilayici in algilayiciDizisi {
            action algilayicikalibrasyonu;
        }

        /* Assignment: sakla the sonuc */
        assign mevcutSicaklik := sicaklikKontrol.okuma;

        action normalIsle;
        action uyariIsle;

        first start then sicaklikKontrol;
    }

    action def VeriIsleme {
        in attribute gecerliMi : Boolean;

        /* If action with guard block */
        if gecerliMi {
            action veriIsle;
            action sonucuSakla;
            first veriIsle then sonucuSakla;
        }
    }
}
