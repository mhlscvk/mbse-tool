package AnalysisAndVerification {
  private import ScalarValues::*;
  private import ISQ::*;

  part def Vehicle {
    attribute mass : Real;
  }

  requirement def MassRequirement {
    attribute massRequired : Real;
    attribute massActual : Real;
  }

  requirement vehicleMassReq : MassRequirement {
    doc /* Vehicle mass shall not exceed 2000 kg. */
    attribute :>> massRequired = 2000.0;
  }

  part vehicle : Vehicle;

  analysis def FuelEconomyAnalysis {
    doc /* Estimate the fuel economy of the vehicle. */
    subject vehicle : Vehicle;
    in attribute scenario : String;
  }

  analysis fuelEconomyAnalysis : FuelEconomyAnalysis {
    doc /* Compute fuel economy for the given scenario. */
  }

  verification def MassTest {
    doc /* Verify the vehicle mass meets the requirement. */
    subject vehicle : Vehicle;
  }

  verification massTest : MassTest {
    doc /* Weigh the vehicle and evaluate pass or fail. */
    objective {
      verify vehicleMassReq;
    }
    action weighVehicle;
    action evaluatePassFail;
    first start then weighVehicle;
    first weighVehicle then evaluatePassFail;
    first evaluatePassFail then done;
  }

  satisfy vehicleMassReq by vehicle;
}