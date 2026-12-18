/*
 * PayandaCore — Payanda Dijital Mühendislik Platformu çekirdek ontolojisi
 * Sürüm: 1.3.0-taslak (2026-12-18): mimari seviyeler (bölüm 3): ArchitectureLevelKind'e `functional`
 * Önceki: 1.2.0-taslak (2026-12-17): ayrıştırma kademesi (bölüm 9), mekanizma (bölüm 8),
 *         kanıtta doğrulama yöntemi (bölüm 6)
 *         1.1.0-taslak (2026-12-11): disiplin tanımları (bölüm 8)
 *
 * Bu kütüphane, "Çekirdek Ontoloji ve Baseline Modeli" dokümanındaki
 * nesne tiplerinin SysML v2 tarafındaki karşılıklarını tanımlar.
 *
 * İlkeler:
 *  - Requirement, Function, SystemElement, Interface, Connection, Parameter,
 *    AnalysisDef ve VerificationCase doğrudan SysML v2 dil yapılarıdır;
 *    burada yeniden tanımlanmazlar, gerektiğinde metadata ile işaretlenirler.
 *  - Model dışında yaşayan nesneler (Item, DesignArtifact, Evidence, Change,
 *    WorkOrder, SerialUnit) modelde metadata ile temsil edilir ve thread
 *    kimliğiyle thread servisine bağlanır.
 *  - Metadata alanlarını sahibi olan uygulama yazar (ör. PayandaItem -> plm).
 *    Modelleyici bu alanları salt okunur görür.
 *  - Gizlilik derecesi ve revizyon şeması kiracı bazında yapılandırılabilir
 *    olduğu için String olarak tutulur; geçerli değerleri thread servisi denetler.
 */
library package PayandaCore {
    private import ScalarValues::*;

    /* ---------------------------------------------------------------
     * 1. Ortak sayım tipleri
     * ------------------------------------------------------------- */

    enum def LifecycleState {
        doc /* Item ve DesignArtifact yaşam döngüsü (plm yönetir). */
        enum draft;
        enum inReview;
        enum released;
        enum obsolete;
    }

    enum def ArchitectureLevelKind {
        enum functional;
        enum logical;
        enum physical;
    }

    enum def ValueSourceKind {
        doc /* Parameter değerinin kaynağı. budget: sistem, computed: cad/sim, measured: uretim/test. */
        enum budget;
        enum computed;
        enum measured;
    }

    enum def EvidenceResult {
        enum passed;
        enum failed;
        enum inconclusive;
    }

    enum def DogrulamaYontemi {
        doc /*
             * Kanıtın doğrulama yöntemi (INCOSE SEH 5. baskı §2.3.5.9): muayene
             * (inspection), analiz (analysis), gösterim (demonstration), test.
             */
        enum muayene;
        enum analiz;
        enum gosterim;
        enum test;
    }

    enum def KademeTuru {
        doc /*
             * Ayrıştırma kademesi (Payanda kararı 1A, 2026-12-17). Sistemler sistemi
             * yalnızca bağımsız işletilen kurucu sistemlerden oluşur (karar 9A).
             */
        enum sistemlerSistemi;
        enum sistem;
        enum altSistem;
        enum bilesen;
    }

    enum def ArtifactDomain {
        enum mechanical;
        enum electronic;
        enum software;
        enum simulation;
        enum document;
    }

    /* ---------------------------------------------------------------
     * 2. Temel: thread kimliği ve güvenlik etiketi
     * ------------------------------------------------------------- */

    abstract metadata def PayandaElement {
        doc /*
             * Tüm Payanda metadata'larının ortak tabanı.
             * threadId biçimi: pyd:<kiracı>:<tip>:<uuid>
             * Sistem uygulamasında doğan elemanlar için SysML v2 eleman kimliği
             * kullanılır; bu durumda threadId boş bırakılabilir.
             */
        attribute threadId : String[0..1];
        attribute ownerApp : String[0..1];
    }

    metadata def SecurityLabel {
        doc /*
             * Nesne düzeyinde güvenlik etiketi (ABAC).
             * classification: kiracının sıralı derece listesinden bir değer.
             * Türetilen nesneler girdilerinin en yüksek etiketini devralır.
             */
        attribute classification : String;
        attribute compartments : String[0..*];
        attribute exportControl : String[0..*];
        attribute releasableTo : String[0..*];
        attribute ownerOrg : String[0..1];
    }

    /* ---------------------------------------------------------------
     * 3. Sistem katmanı işaretleri (sahip: sistem)
     * ------------------------------------------------------------- */

    metadata def ArchitectureLevel :> PayandaElement {
        doc /* Bir part def/part'ın fonksiyonel, mantıksal ya da fiziksel olduğunu belirtir. Etiket yoksa @PayandaItem olan fiziksel sayılır; parça numarası yalnızca fizikselde doğar. */
        :> annotatedElement : SysML::PartDefinition;
        :> annotatedElement : SysML::PartUsage;
        attribute level : ArchitectureLevelKind;
    }

    metadata def ValueSource :> PayandaElement {
        doc /*
             * Bir attribute değerinin kaynağını kaydeder.
             * Aynı Parameter için budget, computed ve measured değerleri ayrı
             * attribute'larda tutulur ve her biri bu metadata ile işaretlenir.
             */
        :> annotatedElement : SysML::AttributeUsage;
        attribute source : ValueSourceKind;
        attribute sourceRef : String[0..1];   // ör. CAD dosyası ya da SimRun thread kimliği
        attribute recordedAt : String[0..1];  // ISO 8601 tarih-saat
    }

    metadata def Suspect {
        doc /*
             * Hedefinde yeni bir versiyon oluştuğu için gözden geçirilmesi
             * gereken bağ. Thread servisi yazar, modelleyici kaldırır.
             */
        :> annotatedElement : SysML::Element;
        attribute changedTarget : String;     // yeni versiyonu oluşan nesnenin kimliği
        attribute since : String;             // ISO 8601 tarih-saat
    }

    /* ---------------------------------------------------------------
     * 4. Konfigürasyon katmanı (sahip: plm)
     * ------------------------------------------------------------- */

    metadata def PayandaItem :> PayandaElement {
        doc /*
             * Bir SystemElement'i plm'deki Item'a bağlar (realize ilişkisi).
             * Tanım sistem'de, kimlik ve yaşam döngüsü plm'dedir.
             */
        :> annotatedElement : SysML::PartDefinition;
        attribute partNumber : String;
        attribute revision : String;          // şema kiracıya göre: A, B ... ya da 01, 02 ...
        attribute version : Natural[0..1];
        attribute lifecycle : LifecycleState;
    }

    metadata def ChangeRef :> PayandaElement {
        doc /* Elemanı etkileyen ECR/ECO kaydı (affect ilişkisinin model tarafı). */
        :> annotatedElement : SysML::Element;
        attribute changeId : String;
        attribute changeKind : String;        // ECR | ECO | Waiver
        attribute status : String;
    }

    /* ---------------------------------------------------------------
     * 5. Tasarım katmanı (sahip: cad / donanim / yazilim / sim)
     * ------------------------------------------------------------- */

    metadata def DesignArtifact :> PayandaElement {
        doc /*
             * Bir Item revizyonunu tanımlayan tasarım dosyası ya da release
             * (describe ilişkisi): STEP modeli, ECAD projesi, Git release, FMU...
             */
        :> annotatedElement : SysML::PartDefinition;
        :> annotatedElement : SysML::PartUsage;
        attribute domain : ArtifactDomain;
        attribute uri : String;               // depo içindeki konum
        attribute format : String;            // STEP AP242, KiCad, git-tag, FMU ...
        attribute revision : String;
        attribute contentHash : String[0..1];
        attribute lifecycle : LifecycleState;
    }

    /* ---------------------------------------------------------------
     * 6. Doğrulama katmanı (sahip: sim / test)
     * ------------------------------------------------------------- */

    metadata def Evidence :> PayandaElement {
        doc /*
             * Bir doğrulama durumunun kanıtı (evidence ilişkisi).
             * Modüller bu tipi genişletir: ör. PayandaSim::SimRun :> Evidence.
             */
        :> annotatedElement : SysML::VerificationCaseUsage;
        :> annotatedElement : SysML::AnalysisCaseUsage;
        attribute result : EvidenceResult;
        attribute producedBy : String;        // uygulama: sim, test ...
        attribute runRef : String;            // kanıtı üreten koşunun thread kimliği
        attribute producedAt : String;        // ISO 8601 tarih-saat
        attribute method : DogrulamaYontemi[0..1];   // 1.2: muayene, analiz, gösterim, test
    }

    /* ---------------------------------------------------------------
     * 7. Üretim katmanı (sahip: uretim)
     * ------------------------------------------------------------- */

    metadata def ProductionRef :> PayandaElement {
        doc /*
             * Bir Item'ın üretim durumunun modeldeki özeti (build ilişkisi).
             * Ayrıntılar (WorkOrder, SerialUnit) uretim uygulamasında kalır;
             * modele yalnızca özet ve bağlantı yazılır.
             */
        :> annotatedElement : SysML::PartDefinition;
        attribute builtRevision : String;
        attribute unitsBuilt : Natural[0..1];
        attribute openWorkOrders : Natural[0..1];
    }
    /* ---------------------------------------------------------------
     * 8. Disiplinler (sahipler: cad, elektronik, yazilim)
     *
     * Bir sistem elemanını gerçekleştiren en alt parça tanımı bunlardan
     * birinden türer (`part def SensorBoardPCB :> ElektronikKart`).
     * Payanda disiplini türetme zincirinden okur; parçaya hangi tasarım
     * dosyasının üretileceği (FreeCAD, KiCad, yazılım deposu) buna göre
     * seçilir. Türemeyen parça disiplinsizdir; zarfı varsa mekanik sayılır.
     * Sistem elemanının kendisi (ör. SensorBoard) türemez: birden çok
     * disipline ayrışır.
     *
     * Öznitelikler burada tanımlanmaz, kurala göre parça tanımında yazılır
     * (yeniden tanımlama gerektirmesin diye):
     *   MekanikParca    : envelopeLength/Width/Height, material, massBudget
     *   ElektronikKart  : envelopeLength/Width/Height (kart ve en yüksek
     *                     bileşen), powerBudget, layerCount
     *   YazilimBileseni : memoryBudget, targetProcessor, repository
     * ------------------------------------------------------------- */

    abstract part def MekanikParca {
        doc /* Mekanik parça: geometrisi FreeCAD (ya da STEP) dosyasıdır. */
    }

    abstract part def ElektronikKart {
        doc /*
             * Elektronik kart: şeması ve yerleşimi KiCad projesidir (Git).
             * Kart üzerindeki parça numaralı bileşenler kullanım olarak yazılır.
             */
    }

    abstract part def YazilimBileseni {
        doc /*
             * Yazılım bileşeni (YKB/CSCI): kaynağı Git deposudur. Kütlesi ve
             * zarfı yoktur; montaja girmez, bir işlemciye tahsis edilir.
             */
    }

    abstract part def Mekanizma :> MekanikParca {
        doc /*
             * Hareketli mekanik montaj (redüktör, menteşe, kızak, döner tabla...).
             * Disiplini mekaniktir; Payanda onu ayrıca "mekanizma" diye gösterir ve
             * davranışının (durum, aksiyon) modelde olmasını bekler.
             */
    }

    /* ---------------------------------------------------------------
     * 9. Ayrıştırma kademesi (sahip: sistem; Payanda yalnızca okur)
     *
     * Bir parça tanımının ayrıştırmadaki kademesini işaretler:
     *   part def Surucu { @Kademe { tur = KademeTuru::altSistem; } ... }
     * Kural: bir parçanın kademesi üstününkinden düşüktür; tek istisna
     * sistemler sistemi içinde sistemler sistemidir. İşaretsiz parçanın
     * kademesini Payanda ağaçtaki yerinden tahmin eder. Alt sistemler
     * işlevseldir, disiplin bileşen kademesinde belirir (karar 5A).
     * Payanda'nın ayrıştırma raporu (MCP `get_decomposition`) kademeleri,
     * dal sayısını (7±2), karmaşıklık dengesini ve doğrulanabilirliği gösterir.
     * ------------------------------------------------------------- */

    metadata def Kademe :> PayandaElement {
        doc /* Ayrıştırma kademesi: sistemler sistemi, sistem, alt sistem ya da bileşen. */
        :> annotatedElement : SysML::PartDefinition;
        attribute tur : KademeTuru;
    }
}
