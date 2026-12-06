package DecisionAndMerge {
  private import ScalarValues::*;

  action def CheckCondition;
  action def ProcessNormal;
  action def ProcessEmergency;
  action def LogResult;

  attribute def Status {
    attribute isNormal : Boolean;
    attribute isEmergency : Boolean;
  }

  action handleEvent {
    attribute status : Status;
    action check : CheckCondition;
    action processNormal : ProcessNormal;
    action processEmergency : ProcessEmergency;
    action log : LogResult;

    first start then check;
    first check then decision1;

    decide decision1;
    if status.isNormal then processNormal;
    if status.isEmergency then processEmergency;

    first processNormal then merge1;
    first processEmergency then merge1;
    merge merge1;
    first merge1 then log;
    first log then done;
  }
}
