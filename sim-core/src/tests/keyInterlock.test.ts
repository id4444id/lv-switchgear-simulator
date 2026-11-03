/**
 * Key Interlock Tests
 * Tests for KEY_REMOVE, KEY_INSERT actions and KeyInterlockManager
 */

import { ConfigLoader } from '../config';
import { StateStore } from '../state';
import { KeyInterlock, KeyInterlockManager } from '../models/KeyInterlock';
import { GlobalState, KeyState, BreakerState } from '../types';

describe('Key Interlock', () => {
    let configLoader: ConfigLoader;
    let stateStore: StateStore;
    let keyManager: KeyInterlockManager;

    beforeAll(() => {
        configLoader = new ConfigLoader('./config-data');
        const topology = configLoader.loadTopology();
        stateStore = new StateStore();
        stateStore.initFromTopology(topology);
    });

    beforeEach(() => {
        // Reset state and key manager before each test
        const topology = configLoader.loadTopology();
        stateStore.initFromTopology(topology);

        keyManager = new KeyInterlockManager();
        // Register test keys
        keyManager.registerKey('KEY_T1_LINK', ['1AA0', '1AA5']);
        keyManager.registerKey('KEY_T3_TIE', ['3AA0', '3AA6']);
    });

    /**
     * Helper to create a minimal global state for testing
     */
    function createTestState(overrides: {
        breakers?: Record<string, Partial<BreakerState>>;
        keys: Record<string, KeyState>;
    }): GlobalState {
        const baseState = stateStore.getState();

        // Apply breaker overrides
        if (overrides.breakers) {
            for (const [id, updates] of Object.entries(overrides.breakers)) {
                if (baseState.breakers[id]) {
                    baseState.breakers[id] = { ...baseState.breakers[id], ...updates };
                }
            }
        }

        // Apply keys
        baseState.keys = overrides.keys;

        return baseState;
    }

    describe('KeyInterlock Class', () => {
        test('should be created with keyId and linkedDevices', () => {
            const interlock = new KeyInterlock('KEY_TEST', ['DEV1', 'DEV2']);

            expect(interlock.keyId).toBe('KEY_TEST');
            expect(interlock.linkedDevices).toEqual(['DEV1', 'DEV2']);
        });
    });

    describe('KEY_REMOVE - Preconditions', () => {
        test('should block key removal when breaker is CLOSED', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA0',
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                breakers: { '1AA0': { contact: 'CLOSED', pos: 'CONNECTED' } },
                keys: { 'KEY_T1_LINK': keyState }
            });

            const result = keyManager.canRemoveKey('KEY_T1_LINK', '1AA0', state);

            expect(result.canDo).toBe(false);
            expect(result.reason).toContain('合闸状态');
            expect(result.reason).toContain('分闸');
        });

        test('should allow key removal when breaker is OPEN', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA0',
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                breakers: { '1AA0': { contact: 'OPEN', pos: 'DISCONNECTED' } },
                keys: { 'KEY_T1_LINK': keyState }
            });

            const result = keyManager.canRemoveKey('KEY_T1_LINK', '1AA0', state);

            expect(result.canDo).toBe(true);
        });

        test('should block key removal when key is not at the specified device', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA5', // Key is at 1AA5
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                breakers: { '1AA0': { contact: 'OPEN' } },
                keys: { 'KEY_T1_LINK': keyState }
            });

            const result = keyManager.canRemoveKey('KEY_T1_LINK', '1AA0', state); // Trying to remove from 1AA0

            expect(result.canDo).toBe(false);
            expect(result.reason).toContain('不在 1AA0');
        });
    });

    describe('KEY_INSERT - Preconditions', () => {
        test('should block key insertion when key is not at OPERATOR', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA0', // Key is at another device
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                keys: { 'KEY_T1_LINK': keyState }
            });

            const result = keyManager.canInsertKey('KEY_T1_LINK', '1AA5', state);

            expect(result.canDo).toBe(false);
            expect(result.reason).toContain('不在操作员手中');
        });

        test('should allow key insertion when key is at OPERATOR and device is in linkedDevices', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: 'OPERATOR',
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                breakers: { '1AA5': { contact: 'OPEN' } },
                keys: { 'KEY_T1_LINK': keyState }
            });

            const result = keyManager.canInsertKey('KEY_T1_LINK', '1AA5', state);

            expect(result.canDo).toBe(true);
        });

        test('should block key insertion into device not in linkedDevices', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: 'OPERATOR',
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                keys: { 'KEY_T1_LINK': keyState }
            });

            // Try to insert into 2AA0 which is not in linkedDevices
            const result = keyManager.canInsertKey('KEY_T1_LINK', '2AA0', state);

            expect(result.canDo).toBe(false);
            expect(result.reason).toContain('不适用于设备');
        });
    });

    describe('Key Uniqueness Constraint', () => {
        test('key can only be in one location at a time', () => {
            // First, key is at 1AA0
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA0',
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                breakers: {
                    '1AA0': { contact: 'CLOSED' },
                    '1AA5': { contact: 'OPEN' }
                },
                keys: { 'KEY_T1_LINK': keyState }
            });

            // Cannot insert into 1AA5 because key is still at 1AA0 (not at OPERATOR)
            const insertResult = keyManager.canInsertKey('KEY_T1_LINK', '1AA5', state);
            expect(insertResult.canDo).toBe(false);

            // Cannot remove from 1AA0 because breaker is CLOSED
            const removeResult = keyManager.canRemoveKey('KEY_T1_LINK', '1AA0', state);
            expect(removeResult.canDo).toBe(false);
        });

        test('should complete full key transfer flow: A -> OPERATOR -> B', () => {
            // Step 1: Key at 1AA0, breaker is OPEN
            let keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA0',
                linkedDevices: ['1AA0', '1AA5']
            };

            let state = createTestState({
                breakers: {
                    '1AA0': { contact: 'OPEN', pos: 'DISCONNECTED' },
                    '1AA5': { contact: 'OPEN', pos: 'CONNECTED' }
                },
                keys: { 'KEY_T1_LINK': keyState }
            });

            // Step 1: Remove key from 1AA0
            const removeResult = keyManager.canRemoveKey('KEY_T1_LINK', '1AA0', state);
            expect(removeResult.canDo).toBe(true);

            // Simulate key removal
            keyState = { ...keyState, location: 'OPERATOR' };
            state = createTestState({
                breakers: {
                    '1AA0': { contact: 'OPEN', pos: 'DISCONNECTED' },
                    '1AA5': { contact: 'OPEN', pos: 'CONNECTED' }
                },
                keys: { 'KEY_T1_LINK': keyState }
            });

            // Step 2: Insert key into 1AA5
            const insertResult = keyManager.canInsertKey('KEY_T1_LINK', '1AA5', state);
            expect(insertResult.canDo).toBe(true);
        });
    });

    describe('KeyInterlockManager', () => {
        test('should register and retrieve keys', () => {
            const manager = new KeyInterlockManager();
            manager.registerKey('KEY_A', ['DEV1', 'DEV2']);
            manager.registerKey('KEY_B', ['DEV3', 'DEV4']);

            expect(manager.getKeyIds()).toContain('KEY_A');
            expect(manager.getKeyIds()).toContain('KEY_B');
            expect(manager.getKey('KEY_A')).toBeDefined();
            expect(manager.getKey('KEY_B')).toBeDefined();
        });

        test('should return error for unknown key', () => {
            const manager = new KeyInterlockManager();
            const state = createTestState({ keys: {} });

            const result = manager.canRemoveKey('UNKNOWN_KEY', 'DEV1', state);

            expect(result.canDo).toBe(false);
            expect(result.reason).toContain('未知钥匙');
        });

        test('should return error for uninitialized key state', () => {
            const manager = new KeyInterlockManager();
            manager.registerKey('KEY_A', ['DEV1']);

            // Key registered but no state in globalState.keys
            const state = createTestState({ keys: {} });

            const result = manager.canRemoveKey('KEY_A', 'DEV1', state);

            expect(result.canDo).toBe(false);
            expect(result.reason).toContain('状态未初始化');
        });

        test('should initialize from config', () => {
            const manager = new KeyInterlockManager();
            manager.initFromConfig([
                { keyId: 'KEY_1', linkedDevices: ['A', 'B'] },
                { keyId: 'KEY_2', linkedDevices: ['C', 'D'] }
            ]);

            expect(manager.getKeyIds()).toHaveLength(2);
            expect(manager.getKey('KEY_1')?.linkedDevices).toEqual(['A', 'B']);
            expect(manager.getKey('KEY_2')?.linkedDevices).toEqual(['C', 'D']);
        });
    });

    describe('Breaker Close with Key Requirement', () => {
        test('should check if key is required to close breaker', () => {
            const keyState: KeyState = {
                keyId: 'KEY_T1_LINK',
                location: '1AA5', // Key is inserted at 1AA5
                linkedDevices: ['1AA0', '1AA5']
            };

            const state = createTestState({
                breakers: { '1AA5': { contact: 'OPEN', keySlot: 'KEY_T1_LINK' } },
                keys: { 'KEY_T1_LINK': keyState }
            });

            const interlock = keyManager.getKey('KEY_T1_LINK');
            expect(interlock).toBeDefined();

            const result = interlock!.canCloseBreakerWithKey(keyState, '1AA5', state);
            expect(result.canDo).toBe(true);
        });
    });
});
