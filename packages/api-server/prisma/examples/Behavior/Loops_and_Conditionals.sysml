package LoopsAndConditionals {
    private import ScalarValues::*;

    attribute def Temperature;
    attribute def Pressure;
    part def Sensor;

    action def MonitorSystem {
        in attribute threshold : Temperature;
        in ref part sensorArray : Sensor[*];
        attribute isStable : Boolean;
        attribute currentTemp : Temperature;

        /* Conditional action: check sensor reading */
        action checkTemp {
            out attribute reading : Temperature;
        }

        /* While loop: keep monitoring until stable */
        action monitorLoop while not isStable {
            action readSensor;
            action evaluateReading;
            first readSensor then evaluateReading;
        }

        /* For loop: iterate over sensor array */
        action calibrateAll for sensor : Sensor in sensorArray {
            action calibrateSensor;
        }

        /* Assignment: store the result */
        assign currentTemp := checkTemp.reading;

        action processNormal;
        action processAlert;

        first start then checkTemp;
    }

    action def DataProcessing {
        in attribute isValid : Boolean;

        /* If action with guard block */
        if isValid {
            action processData;
            action storeResult;
            first processData then storeResult;
        }
    }
}
