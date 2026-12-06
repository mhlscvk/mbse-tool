/*
 * Smoke-test fixture: requirements, parts with metadata and multiplicity,
 * satisfy (with feature chains) and allocate.
 */
package PodModel {
    private import CoreLib::*;
    private import ISQ::*;
    private import SI::*;

    // COMMENT-MARKER
    requirement def <'POD-001'> MassReq {
        doc /* Total mass shall not exceed 4.5 kg. */
        subject target : Pod;
        require constraint { target.massBudget <= 4.5 [kg] }
    }
    requirement def <'POD-002'> PowerReq {
        subject psu : Supply;
    }

    requirement mass : MassReq;
    requirement power : PowerReq;

    action def ConditionPower;
    action conditionPower : ConditionPower;

    part def Pod {
        @ItemInfo { partNumber = "PN-POD-0001"; revision = "B"; lifecycle = LifecycleState::released; }
        attribute massBudget : MassValue = 4.5 [kg];
        part psu : Supply;
        part connector : Plug[3];
    }
    part def Supply {
        @ItemInfo { partNumber = "PN-PSU-0042"; revision = "A"; lifecycle = LifecycleState::draft; }
    }
    part def Plug {
        @ItemInfo { partNumber = "PN-CON-0007"; revision = "A"; lifecycle = LifecycleState::released; }
    }

    part pod : Pod;
    satisfy mass by pod;
    satisfy power by pod.psu;
    allocate conditionPower to pod.psu;
}
