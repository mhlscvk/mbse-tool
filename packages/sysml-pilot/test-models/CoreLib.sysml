/* Smoke-test fixture: a stand-in for a company core library. */
package CoreLib {
    private import ScalarValues::*;

    enum def LifecycleState {
        enum draft;
        enum released;
    }

    metadata def ItemInfo {
        attribute partNumber : String;
        attribute revision : String;
        attribute lifecycle : LifecycleState;
    }
}
