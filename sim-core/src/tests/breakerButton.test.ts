/**
 * Breaker Button Tests
 * Tests for individual button operations on MasterpactPanel
 * Covers: PUSH_OFF, PUSH_ON, RACK_IN, RACK_OUT, CHARGE, LOTO
 */

import { ACB_DRAWOUT } from '../models/ACB_DRAWOUT';
import { ACB_DRAWOUT_WITH_LOTO } from '../models/ACB_DRAWOUT_WITH_LOTO';
import { BreakerState, PositionState, ContactState } from '../types';

describe('Breaker Button Tests', () => {
    /**
     * Helper to create a breaker state
     */
    function createBreakerState(overrides: Partial<BreakerState> = {}): BreakerState {
        return {
            id: 'TEST_BREAKER',
            contact: 'OPEN',
            pos: 'DISCONNECTED',
            tag_LOTO: 'OFF',
            charged: false,
            ...overrides
        };
    }

    describe('ACB_DRAWOUT - Basic Breaker', () => {
        let breaker: ACB_DRAWOUT;

        beforeEach(() => {
            breaker = new ACB_DRAWOUT('3AA0');
        });

        describe('PUSH_OFF (BREAKER_OPEN)', () => {
            test('should always allow opening breaker', () => {
                const state = createBreakerState({ contact: 'CLOSED', pos: 'CONNECTED' });
                const result = breaker.canOpen(state);
                expect(result.canDo).toBe(true);
            });

            test('should allow opening even when already open', () => {
                const state = createBreakerState({ contact: 'OPEN' });
                const result = breaker.canOpen(state);
                expect(result.canDo).toBe(true);
            });

            test('should allow opening in TEST position', () => {
                const state = createBreakerState({ contact: 'CLOSED', pos: 'TEST' });
                const result = breaker.canOpen(state);
                expect(result.canDo).toBe(true);
            });
        });

        describe('PUSH_ON (BREAKER_CLOSE)', () => {
            test('should allow closing when CONNECTED and charged', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: true
                });
                const result = breaker.canClose(state);
                expect(result.canDo).toBe(true);
            });

            test('should block closing when not in CONNECTED position', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'TEST',
                    charged: true
                });
                const result = breaker.canClose(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('CONNECTED');
            });

            test('should block closing when DISCONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    charged: true
                });
                const result = breaker.canClose(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('CONNECTED');
            });

            test('should block closing when not charged', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: false
                });
                const result = breaker.canClose(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('储能');
            });
        });

        describe('RACK_OUT (BREAKER_RACK_OUT)', () => {
            test('should allow rack out from CONNECTED when OPEN', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED'
                });
                const result = breaker.canRackOut(state);
                expect(result.canDo).toBe(true);
            });

            test('should allow rack out from TEST when OPEN', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'TEST'
                });
                const result = breaker.canRackOut(state);
                expect(result.canDo).toBe(true);
            });

            test('should block rack out when CLOSED', () => {
                const state = createBreakerState({
                    contact: 'CLOSED',
                    pos: 'CONNECTED'
                });
                const result = breaker.canRackOut(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('分闸');
            });

            test('should block rack out when already DISCONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED'
                });
                const result = breaker.canRackOut(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('DISCONNECTED');
            });
        });

        describe('RACK_IN (BREAKER_RACK_IN)', () => {
            test('should allow rack in from DISCONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED'
                });
                const result = breaker.canRackIn(state);
                expect(result.canDo).toBe(true);
            });

            test('should allow rack in from TEST', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'TEST'
                });
                const result = breaker.canRackIn(state);
                expect(result.canDo).toBe(true);
            });

            test('should block rack in when already CONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED'
                });
                const result = breaker.canRackIn(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('CONNECTED');
            });
        });

        describe('CHARGE (BREAKER_CHARGE)', () => {
            test('should allow charging when CONNECTED and not charged', () => {
                const state = createBreakerState({
                    pos: 'CONNECTED',
                    charged: false
                });
                const result = breaker.canCharge(state);
                expect(result.canDo).toBe(true);
            });

            test('should block charging when not CONNECTED', () => {
                const state = createBreakerState({
                    pos: 'TEST',
                    charged: false
                });
                const result = breaker.canCharge(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('CONNECTED');
            });

            test('should block charging when DISCONNECTED', () => {
                const state = createBreakerState({
                    pos: 'DISCONNECTED',
                    charged: false
                });
                const result = breaker.canCharge(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('CONNECTED');
            });

            test('should block charging when already charged', () => {
                const state = createBreakerState({
                    pos: 'CONNECTED',
                    charged: true
                });
                const result = breaker.canCharge(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('已经储能');
            });
        });

        describe('getValidActions', () => {
            test('should return BREAKER_OPEN when CLOSED', () => {
                const state = createBreakerState({
                    contact: 'CLOSED',
                    pos: 'CONNECTED',
                    charged: false
                });
                const actions = breaker.getValidActions(state);
                expect(actions).toContain('BREAKER_OPEN');
                expect(actions).not.toContain('BREAKER_CLOSE');
            });

            test('should return BREAKER_CLOSE when OPEN, CONNECTED, and charged', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: true
                });
                const actions = breaker.getValidActions(state);
                expect(actions).toContain('BREAKER_CLOSE');
                expect(actions).not.toContain('BREAKER_OPEN');
            });

            test('should return BREAKER_RACK_OUT, BREAKER_CHARGE when OPEN, CONNECTED, not charged', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: false
                });
                const actions = breaker.getValidActions(state);
                expect(actions).toContain('BREAKER_RACK_OUT');
                expect(actions).toContain('BREAKER_CHARGE');
                expect(actions).not.toContain('BREAKER_RACK_IN');
            });

            test('should return BREAKER_RACK_IN when DISCONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED'
                });
                const actions = breaker.getValidActions(state);
                expect(actions).toContain('BREAKER_RACK_IN');
                expect(actions).not.toContain('BREAKER_RACK_OUT');
            });
        });
    });

    describe('ACB_DRAWOUT_WITH_LOTO - Breaker with LOTO', () => {
        let breaker: ACB_DRAWOUT_WITH_LOTO;

        beforeEach(() => {
            breaker = new ACB_DRAWOUT_WITH_LOTO('3AA6');
        });

        describe('LOTO_ATTACH (挂牌)', () => {
            test('should allow attaching LOTO when OPEN, DISCONNECTED, no existing LOTO', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canAttachLOTO(state);
                expect(result.canDo).toBe(true);
            });

            test('should block attaching LOTO when CLOSED', () => {
                const state = createBreakerState({
                    contact: 'CLOSED',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canAttachLOTO(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('分闸');
            });

            test('should block attaching LOTO when CONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canAttachLOTO(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('分离位');
            });

            test('should block attaching LOTO when in TEST position', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'TEST',
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canAttachLOTO(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('分离位');
            });

            test('should block attaching LOTO when already attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'ON'
                });
                const result = breaker.canAttachLOTO(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('已经挂牌');
            });
        });

        describe('LOTO_REMOVE (摘牌)', () => {
            test('should allow removing LOTO when attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'ON'
                });
                const result = breaker.canRemoveLOTO(state);
                expect(result.canDo).toBe(true);
            });

            test('should block removing LOTO when not attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canRemoveLOTO(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('未挂牌');
            });
        });

        describe('LOTO blocks RACK_IN', () => {
            test('should block rack in when LOTO is attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'ON'
                });
                const result = breaker.canRackIn(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('挂牌');
            });

            test('should allow rack in when LOTO is not attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canRackIn(state);
                expect(result.canDo).toBe(true);
            });
        });

        describe('LOTO blocks CLOSE', () => {
            test('should block closing when LOTO is attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: true,
                    tag_LOTO: 'ON'
                });
                const result = breaker.canClose(state);
                expect(result.canDo).toBe(false);
                expect(result.reason).toContain('挂牌');
            });

            test('should allow closing when LOTO is not attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: true,
                    tag_LOTO: 'OFF'
                });
                const result = breaker.canClose(state);
                expect(result.canDo).toBe(true);
            });
        });

        describe('getValidActions with LOTO', () => {
            test('should include LOTO_ATTACH when conditions met', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'OFF'
                });
                const actions = breaker.getValidActions(state);
                expect(actions).toContain('LOTO_ATTACH');
                expect(actions).not.toContain('LOTO_REMOVE');
            });

            test('should include LOTO_REMOVE when LOTO attached', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED',
                    tag_LOTO: 'ON'
                });
                const actions = breaker.getValidActions(state);
                expect(actions).toContain('LOTO_REMOVE');
                expect(actions).not.toContain('LOTO_ATTACH');
                expect(actions).not.toContain('BREAKER_RACK_IN'); // Blocked by LOTO
            });

            test('should not include LOTO_ATTACH when CONNECTED', () => {
                const state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    tag_LOTO: 'OFF'
                });
                const actions = breaker.getValidActions(state);
                expect(actions).not.toContain('LOTO_ATTACH');
            });
        });
    });

    describe('State Transitions', () => {
        describe('Complete Rack Out Sequence: CONNECTED -> TEST -> DISCONNECTED', () => {
            let breaker: ACB_DRAWOUT;

            beforeEach(() => {
                breaker = new ACB_DRAWOUT('3AA0');
            });

            test('should allow full rack out sequence when OPEN', () => {
                // Step 1: Start at CONNECTED, OPEN
                let state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED'
                });

                // First RACK_OUT: CONNECTED -> TEST
                expect(breaker.canRackOut(state).canDo).toBe(true);

                // Simulate state change
                state = { ...state, pos: 'TEST' };

                // Second RACK_OUT: TEST -> DISCONNECTED
                expect(breaker.canRackOut(state).canDo).toBe(true);

                // Simulate state change
                state = { ...state, pos: 'DISCONNECTED' };

                // Third RACK_OUT: should fail (already DISCONNECTED)
                expect(breaker.canRackOut(state).canDo).toBe(false);
            });
        });

        describe('Complete Rack In Sequence: DISCONNECTED -> TEST -> CONNECTED', () => {
            let breaker: ACB_DRAWOUT;

            beforeEach(() => {
                breaker = new ACB_DRAWOUT('3AA0');
            });

            test('should allow full rack in sequence', () => {
                // Step 1: Start at DISCONNECTED
                let state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'DISCONNECTED'
                });

                // First RACK_IN: DISCONNECTED -> TEST
                expect(breaker.canRackIn(state).canDo).toBe(true);

                // Simulate state change
                state = { ...state, pos: 'TEST' };

                // Second RACK_IN: TEST -> CONNECTED
                expect(breaker.canRackIn(state).canDo).toBe(true);

                // Simulate state change
                state = { ...state, pos: 'CONNECTED' };

                // Third RACK_IN: should fail (already CONNECTED)
                expect(breaker.canRackIn(state).canDo).toBe(false);
            });
        });

        describe('Close Sequence: OPEN -> CHARGE -> CLOSE', () => {
            let breaker: ACB_DRAWOUT;

            beforeEach(() => {
                breaker = new ACB_DRAWOUT('3AA0');
            });

            test('should require charging before closing', () => {
                // Start: OPEN, CONNECTED, not charged
                let state = createBreakerState({
                    contact: 'OPEN',
                    pos: 'CONNECTED',
                    charged: false
                });

                // Cannot close without charging
                expect(breaker.canClose(state).canDo).toBe(false);

                // Can charge
                expect(breaker.canCharge(state).canDo).toBe(true);

                // Simulate charge
                state = { ...state, charged: true };

                // Now can close
                expect(breaker.canClose(state).canDo).toBe(true);
            });
        });

        describe('LOTO Workflow: Isolate -> LOTO -> Work -> Restore', () => {
            let breaker: ACB_DRAWOUT_WITH_LOTO;

            beforeEach(() => {
                breaker = new ACB_DRAWOUT_WITH_LOTO('3AA6');
            });

            test('should complete full LOTO workflow', () => {
                // Step 1: Start in CLOSED, CONNECTED
                let state = createBreakerState({
                    contact: 'CLOSED',
                    pos: 'CONNECTED',
                    tag_LOTO: 'OFF'
                });

                // Cannot attach LOTO when CLOSED
                expect(breaker.canAttachLOTO(state).canDo).toBe(false);

                // Step 2: Open
                expect(breaker.canOpen(state).canDo).toBe(true);
                state = { ...state, contact: 'OPEN' };

                // Still cannot attach LOTO (not DISCONNECTED)
                expect(breaker.canAttachLOTO(state).canDo).toBe(false);

                // Step 3: Rack out to TEST
                expect(breaker.canRackOut(state).canDo).toBe(true);
                state = { ...state, pos: 'TEST' };

                // Still cannot attach LOTO (not DISCONNECTED)
                expect(breaker.canAttachLOTO(state).canDo).toBe(false);

                // Step 4: Rack out to DISCONNECTED
                expect(breaker.canRackOut(state).canDo).toBe(true);
                state = { ...state, pos: 'DISCONNECTED' };

                // Now can attach LOTO
                expect(breaker.canAttachLOTO(state).canDo).toBe(true);

                // Step 5: Attach LOTO
                state = { ...state, tag_LOTO: 'ON' };

                // Cannot rack in with LOTO
                expect(breaker.canRackIn(state).canDo).toBe(false);

                // Step 6: Work phase (LOTO in place)...

                // Step 7: Remove LOTO
                expect(breaker.canRemoveLOTO(state).canDo).toBe(true);
                state = { ...state, tag_LOTO: 'OFF' };

                // Step 8: Now can rack in
                expect(breaker.canRackIn(state).canDo).toBe(true);
                state = { ...state, pos: 'TEST' };

                expect(breaker.canRackIn(state).canDo).toBe(true);
                state = { ...state, pos: 'CONNECTED' };

                // Step 9: Charge
                expect(breaker.canCharge(state).canDo).toBe(true);
                state = { ...state, charged: true };

                // Step 10: Close
                expect(breaker.canClose(state).canDo).toBe(true);
            });
        });
    });

    describe('Error Message Quality', () => {
        test('should provide Chinese error messages', () => {
            const breaker = new ACB_DRAWOUT('3AA0');

            const closeResult = breaker.canClose(createBreakerState({
                pos: 'CONNECTED',
                charged: false
            }));
            expect(closeResult.reason).toContain('储能');

            const rackOutResult = breaker.canRackOut(createBreakerState({
                contact: 'CLOSED',
                pos: 'CONNECTED'
            }));
            expect(rackOutResult.reason).toContain('分闸');
        });

        test('should include breaker ID in error messages', () => {
            const breaker = new ACB_DRAWOUT('3AA0');

            const result = breaker.canClose(createBreakerState({
                pos: 'DISCONNECTED',
                charged: false
            }));
            expect(result.reason).toContain('3AA0');
        });
    });

    describe('Edge Cases', () => {
        test('should handle undefined charged state as not charged', () => {
            const breaker = new ACB_DRAWOUT('3AA0');
            const state: BreakerState = {
                id: 'TEST',
                contact: 'OPEN',
                pos: 'CONNECTED'
                // charged is undefined
            };
            const result = breaker.canClose(state);
            expect(result.canDo).toBe(false);
        });

        test('should handle undefined LOTO state as OFF', () => {
            const breaker = new ACB_DRAWOUT_WITH_LOTO('3AA6');
            const state: BreakerState = {
                id: 'TEST',
                contact: 'OPEN',
                pos: 'DISCONNECTED'
                // tag_LOTO is undefined
            };
            const result = breaker.canRackIn(state);
            expect(result.canDo).toBe(true);
        });
    });
});
