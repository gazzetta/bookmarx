import { BookmarkManager } from './BookmarkManager';
import { SyncManager } from './SyncManager';
import { StorageManager } from './StorageManager';
import { detectBrowser } from './utils/browserDetect';
import { API_BASE_URL, GOOGLE_CLIENT_ID } from '../config';

class BackgroundService {
    private bookmarkManager: BookmarkManager;
    private syncManager: SyncManager;
    private storageManager: StorageManager;
    private isInitialized: boolean = false;
    private readonly statusCheckAlarmName = 'sync-status-check';
    // The development build keeps a short alarm cycle for regression tests.
    private readonly statusCheckIntervalMinutes = API_BASE_URL.startsWith('https:') ? 5 : 0.5;

    constructor() {
        this.initializeServices();
        this.setupEventListeners();
    }

    private async initializeServices(): Promise<void> {
        if (this.isInitialized) return;

        try {
            this.storageManager = new StorageManager();
            this.bookmarkManager = new BookmarkManager(this.storageManager);
            this.syncManager = new SyncManager(this.storageManager);

            await this.bookmarkManager.initialize();
            await this.storageManager.initialize();
            await this.syncManager.initialize();
            await this.setupNotificationSchedule();

            this.isInitialized = true;
            console.log('BookMarx background service initialized');
        } catch (error) {
            console.error('Failed to initialize background service:', error);
        }
    }

    private setupEventListeners(): void {
        // Existing listeners
        chrome.runtime.onInstalled.addListener(this.handleInstall.bind(this));
        chrome.runtime.onStartup.addListener(this.handleStartup.bind(this));
        chrome.alarms.onAlarm.addListener((alarm) => {
            if (alarm.name === this.statusCheckAlarmName) {
                void this.checkSyncStatusAndNotify();
            }
        });

        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message.action === 'getAuthState') {
                // Use callback style for Firefox MV2 compatibility
                chrome.storage.local.get('auth', (storage) => {
                    if (chrome.runtime.lastError) {
                        console.error('Error getting auth state:', chrome.runtime.lastError);
                        sendResponse({ auth: null });
                        return;
                    }

                    sendResponse({ auth: storage.auth || null, capabilities: { emptyCollectionBaseline: true, emailVerification: true } });
                });
                return true; // Keep the message channel open for async response
            }

            if (message.action === 'debugStorage') {
                (async () => {
                    try {
                        await this.storageManager.debugCurrentState();
                        const storageData = await this.storageManager.getData();
                        sendResponse({
                            success: true,
                            data: {
                                userId: storageData?.userId,
                                deviceId: storageData?.deviceId,
                                browserInstanceId: storageData?.browserInstanceId,
                                lastSync: storageData?.lastSync,
                                settings: storageData?.settings,
                                pendingChanges: storageData?.changes?.length || 0,
                                changes: storageData?.changes || []
                            }
                        });
                    } catch (error) {
                        console.error('Debug Storage Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true; // Keep the message channel open for async response
            }

            if (message.action === 'testNotification') {
                (async () => {
                    try {
                        const notified = await this.showNotification(
                            'bookmarx-test',
                            'BookMarx: Test notification',
                            'If you can read this, notifications are working.'
                        );
                        sendResponse({ success: notified });
                    } catch (error) {
                        console.error('Test Notification Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            if (message.action === 'resetNotificationState') {
                (async () => {
                    try {
                        await this.setNotificationState({ localCount: 0, remoteCount: 0, lastNotifiedCollectionUpdatedAt: undefined });
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('Reset Notification State Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            if (message.action === 'getAuth') {
                (async () => {
                    try {
                        const auth = await this.storageManager.getAuth();
                        sendResponse({ success: true, data: auth });
                    } catch (error) {
                        console.error('Get Auth Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            if (message.action === 'setAuth') {
                (async () => {
                    try {
                        await this.syncManager.withOperationLock(() => this.storageManager.setAuth(message.data));
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('Set Auth Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            if (message.action === 'googleLogin') {
                (async () => {
                    try {
                        const redirectUrl = chrome.identity.getRedirectURL();
                        const clientId = GOOGLE_CLIENT_ID;
                        const state = crypto.randomUUID();
                        const scopes = encodeURIComponent('email profile');
                        const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&response_type=token&redirect_uri=${encodeURIComponent(redirectUrl)}&scope=${scopes}&state=${encodeURIComponent(state)}`;

                        console.log('[GoogleLogin] Redirect URL:', redirectUrl);
                        console.log('[GoogleLogin] Client ID:', clientId);
                        console.log('[GoogleLogin] Starting launchWebAuthFlow...');

                        const responseUrl = await new Promise<string>((resolve, reject) => {
                            chrome.identity.launchWebAuthFlow(
                                { url: authUrl, interactive: true },
                                (callbackUrl) => {
                                    if (chrome.runtime.lastError || !callbackUrl) {
                                        console.error('[GoogleLogin] launchWebAuthFlow error:', chrome.runtime.lastError);
                                        reject(new Error(chrome.runtime.lastError?.message || 'Google authorization failed'));
                                        return;
                                    }
                                    resolve(callbackUrl);
                                }
                            );
                        });

                        const hashParams = new URLSearchParams(responseUrl.split('#')[1]);
                        if (!responseUrl.startsWith(redirectUrl) || hashParams.get('state') !== state) throw new Error('Google authorization response does not match this sign-in attempt');
                        const accessToken = hashParams.get('access_token');
                        if (!accessToken) {
                            throw new Error('No access token in Google response');
                        }

                        console.log('[GoogleLogin] Got access token, calling backend API...');
                        const response = await fetch(`${API_BASE_URL}/api/v1/auth/google`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ accessToken })
                        });

                        const payload = await response.json();
                        if (!response.ok || !payload.success) {
                            throw new Error(payload.error?.message || 'Google login failed');
                        }

                        await this.syncManager.withOperationLock(() => this.storageManager.setAuth(payload.data));
                        console.log('[GoogleLogin] Auth stored successfully');
                        sendResponse({ success: true, data: payload.data });
                    } catch (error) {
                        console.error('[GoogleLogin] Error:', error);
                        sendResponse({
                            success: false,
                            error: { message: error instanceof Error ? error.message : 'Google login failed' }
                        });
                    }
                })();
                return true;
            }

            if (message.action === 'clearAuth') {
                (async () => {
                    try {
                        await this.syncManager.withOperationLock(() => this.storageManager.clearAuth());
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('Clear Auth Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            if (message.action === 'clearStorage') {
                (async () => {
                    try {
                        await this.syncManager.withOperationLock(() => this.storageManager.clearAllStorage());
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('Clear Storage Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true; // Keep the message channel open for async response
            }

            if (message.action === 'getBrowserInfo') {
                (async () => {
                    try {
                        const browserInfo = await detectBrowser();
                        sendResponse({ success: true, data: browserInfo });
                    } catch (error) {
                        console.error('Get Browser Info Error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            // Existing sync handler
            if (message.action === 'syncNow') {
                console.log('Received sync request from popup');
                this.syncManager.sync()
                    .then(result => {
                        console.log('Sync completed with result:', result);
                        sendResponse({ success: result });
                        if (result) this.refreshNotificationsAfterSync();
                    })
                    .catch(error => {
                        // Check if this is a LimitError with additional details
                        if (error.name === 'LimitError') {
                            console.warn('Sync blocked by limit:', error.message);
                            sendResponse({
                                success: false,
                                error: {
                                    message: error.message,
                                    code: error.code,
                                    upgradeUrl: error.upgradeUrl
                                }
                            });
                        } else {
                            console.error('Sync error:', error);
                            sendResponse({
                                success: false,
                                error: { message: error instanceof Error ? error.message : 'Unknown error' }
                            });
                        }
                    });
                return true; // Keep the message channel open for async response
            }

            // Get master collection summary
            if (message.action === 'getMasterCollectionSummary') {
                console.log('Received request for master collection summary');
                this.syncManager.getMasterCollectionSummary()
                    .then(result => {
                        console.log('Got master collection summary:', result);
                        sendResponse(result);
                    })
                    .catch(error => {
                        console.error('Error getting master collection summary:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    });
                return true; // Keep the message channel open for async response
            }

            // Get master collection URLs for comparison with local bookmarks
            if (message.action === 'getMasterCollectionUrls') {
                (async () => {
                    try {
                        const masterData = await this.syncManager.fetchMasterCollectionPublic();
                        if (!masterData.success) {
                            sendResponse({ success: false, error: masterData.error });
                            return;
                        }
                        const urls = new Set<string>();
                        for (const b of masterData.data?.bookmarks || []) {
                            if (b.url) urls.add(b.url.toLowerCase().trim());
                        }
                        sendResponse({ success: true, data: { urls: Array.from(urls) } });
                    } catch (error) {
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            // List user collections
            if (message.action === 'listCollections') {
                (async () => {
                    try {
                        const result = await this.syncManager.listCollections();
                        sendResponse(result);
                    } catch (error) {
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            // Get current collection info
            if (message.action === 'getCurrentCollection') {
                (async () => {
                    try {
                        const collectionId = await this.storageManager.getCollectionId();
                        const collectionName = await this.storageManager.getCollectionName();
                        sendResponse({
                            success: true,
                            data: { collectionId, collectionName }
                        });
                    } catch (error) {
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            // Get device ID
            if (message.action === 'getDeviceId') {
                (async () => {
                    try {
                        const deviceId = await this.storageManager.getBrowserInstanceId();
                        sendResponse({
                            success: true,
                            data: { deviceId }
                        });
                    } catch (error) {
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            // Switch to a different collection
            if (message.action === 'switchCollection') {
                (async () => {
                    try {
                        const { collectionId, collectionName } = message.data;
                        const result = await this.syncManager.switchCollection(collectionId, collectionName);
                        sendResponse(result);
                    } catch (error) {
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    }
                })();
                return true;
            }

            // Overwrite from master collection
            if (message.action === 'overwriteFromMaster') {
                console.log('Received request to overwrite from master collection');
                this.syncManager.overwriteFromMaster()
                    .then(result => {
                        console.log('Overwrite completed with result:', result);
                        sendResponse(result);
                    })
                    .catch(error => {
                        console.error('Overwrite error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    });
                return true; // Keep the message channel open for async response
            }

            // Overwrite remote collection with local bookmarks
            if (message.action === 'overwriteRemote') {
                console.log('Received request to overwrite remote collection with local bookmarks');
                this.syncManager.overwriteRemote()
                    .then((result: any) => {
                        console.log('Overwrite remote completed with result:', result);
                        sendResponse(result);
                    })
                    .catch((error: any) => {
                        console.error('Overwrite remote error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    });
                return true;
            }

            if (message.action === 'refreshAuth' || message.action === 'resendVerification') {
                this.syncManager.withOperationLock(async () => {
                    const auth = (await this.storageManager.getData())?.auth;
                    if (!auth) return { success: false, error: { message: 'Sign in first.' } };
                    const refresh = message.action === 'refreshAuth';
                    const response = await fetch(`${API_BASE_URL}/api/v1/auth/${refresh ? 'me' : 'resend-verification'}`, {
                        method: refresh ? 'GET' : 'POST', headers: { Authorization: `Bearer ${auth.token}` }, signal: AbortSignal.timeout(15000) });
                    const result = await response.json();
                    if (!response.ok || !result.success) return result;
                    if (refresh && JSON.stringify(auth.user) !== JSON.stringify(result.data)) {
                        await this.storageManager.setAuth({ token: auth.token, user: result.data });
                    }
                    return result;
                }).then(sendResponse).catch(() => sendResponse({ success: false, error: { message: 'Could not reach BookMarx. Please try again.' } }));
                return true;
            }

            if (message.action === 'baselineEmptyCollection') {
                this.syncManager.baselineEmptyCollection().then(sendResponse).catch(error => {
                    sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) });
                });
                return true;
            }

            // Merge local bookmarks into master collection
            if (message.action === 'mergeIntoMaster') {
                console.log('Received request to merge local bookmarks into master');
                this.syncManager.mergeIntoMaster()
                    .then(result => {
                        console.log('Merge completed with result:', result);
                        sendResponse(result);
                        if (result?.success) this.refreshNotificationsAfterSync();
                    })
                    .catch(error => {
                        console.error('Merge error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    });
                return true; // Keep the message channel open for async response
            }

            // Sync down (pull changes from server to local browser)
            if (message.action === 'syncDown') {
                console.log('Received request to sync down from master');
                this.syncManager.syncDown()
                    .then(async result => {
                        console.log('Sync down completed with result:', result);
                        // A successful pull applied everything pending: that episode is over.
                        if (result?.success) {
                            const state = await this.getNotificationState().catch(() => null);
                            if (state?.remoteCount) await this.setNotificationState({ ...state, remoteCount: 0 }).catch(() => {});
                        }
                        sendResponse(result);
                        if (result?.success) this.refreshNotificationsAfterSync();
                    })
                    .catch(error => {
                        console.error('Sync down error:', error);
                        sendResponse({
                            success: false,
                            error: error instanceof Error ? error.message : 'Unknown error'
                        });
                    });
                return true; // Keep the message channel open for async response
            }

            // Sync status handler
            if (message.action === 'getSyncStatus') {
                (async () => {
                    try {
                        // First check local storage
                        const storageData = await this.storageManager.getData();
                        const hasInitialSync = storageData?.lastSync != null && storageData.lastSync > 0;
                        const authToken = await this.storageManager.getAuthToken();

                        if (!authToken) {
                            sendResponse({
                                success: false,
                                error: {
                                    message: 'Not authenticated'
                                }
                            });
                            return;
                        }

                        const localChanges = await this.storageManager.getQueuedChanges();
                        const local = {
                            adds: localChanges.filter(c => c.type === 'CREATE').length,
                            updates: localChanges.filter(c => c.type === 'UPDATE').length,
                            moves: localChanges.filter(c => c.type === 'MOVE').length,
                            deletes: localChanges.filter(c => c.type === 'DELETE').length
                        };

                        let serverStatus: any | null = null;
                        try {
                            const browserInstanceId = await this.storageManager.getBrowserInstanceId();
                            serverStatus = await this.getServerSyncStatus(authToken, browserInstanceId);
                        } catch (error) {
                            if (!hasInitialSync) {
                                throw error;
                            }
                        }

                        const needsInitialSync = serverStatus?.data?.needsInitialSync ?? false;
                        const remote = serverStatus?.data?.pendingChanges || {
                            adds: 0,
                            updates: 0,
                            moves: 0,
                            deletes: 0
                        };

                        const localCount = local.adds + local.updates + local.moves + local.deletes;
                        const remoteCount = (remote.adds || 0) + (remote.updates || 0) + (remote.moves || 0) + (remote.deletes || 0) +
                            (remote.addsFolders || 0) + (remote.updatesFolders || 0) + (remote.deletesFolders || 0);
                        await this.maybeNotifySyncStatus(localCount, remoteCount);

                        sendResponse({
                            success: true,
                            data: {
                                needsInitialSync,
                                local,
                                remote
                            }
                        });
                    } catch (error) {
                        console.error('Error getting sync status:', error);
                        sendResponse({
                            success: false,
                            error: {
                                message: 'Failed to get sync status',
                                details: error instanceof Error ? error.message : String(error)
                            }
                        });
                    }
                })();
                return true; // Keep the message channel open for async response
            }
            sendResponse({ success: false, error: { code: 'UNSUPPORTED_MESSAGE', message: 'This background version does not support the requested action.' } });
            return false;
        });
    }

    private async setupNotificationSchedule(): Promise<void> {
        chrome.alarms.create(this.statusCheckAlarmName, {
            periodInMinutes: this.statusCheckIntervalMinutes
        });
        await this.checkSyncStatusAndNotify();
    }

    // A pull or upload ends the pending episode the last alert was about. Check again now, so the saved counts drop
    // to zero and the next change raises a fresh alert. Without this, a browser closed before the next timed check
    // kept the old counts and never alerted about later changes.
    private refreshNotificationsAfterSync(): void {
        void this.checkSyncStatusAndNotify().catch(error => console.warn('[Notifications] Post-sync check failed:', error));
    }

    private async checkSyncStatusAndNotify(): Promise<void> {
        await this.syncManager.baselineEmptyCollection();
        return this.syncManager.withOperationLock(() => this.checkSyncStatusAndNotifyUnlocked());
    }

    private async checkSyncStatusAndNotifyUnlocked(): Promise<void> {
        try {
            console.log('[Notifications] Checking sync status...');
            const authToken = await this.storageManager.getAuthToken();
            if (!authToken) {
                return;
            }

            const browserInstanceId = await this.storageManager.getBrowserInstanceId();
            if (!browserInstanceId) {
                return;
            }

            const localCount = await this.storageManager.getQueuedChangesCount();
            const serverStatus = await this.getServerSyncStatus(authToken, browserInstanceId);
            const needsInitialSync = serverStatus?.data?.needsInitialSync ?? false;
            if (needsInitialSync) {
                console.log('[Notifications] Initial sync required; skipping remote check.');
                await this.maybeNotifySyncStatus(localCount, 0);
                return;
            }

            const remote = serverStatus?.data?.pendingChanges || {
                adds: 0,
                updates: 0,
                moves: 0,
                deletes: 0
            };
            const remoteCount = (remote.adds || 0) + (remote.updates || 0) + (remote.moves || 0) + (remote.deletes || 0) +
                (remote.addsFolders || 0) + (remote.updatesFolders || 0) + (remote.deletesFolders || 0);

            // Revision counts cover website and peer changes. Do not also emit a
            // timestamp-based collection alert for the same pending work.
            console.log('[Notifications] Counts', { localCount, remoteCount });
            await this.maybeNotifySyncStatus(localCount, remoteCount);
        } catch (error) {
            console.error('Error checking sync status for notifications:', error);
        }
    }

    private async getServerSyncStatus(authToken: string, browserInstanceId: string): Promise<any> {
        const collectionId = await this.storageManager.getCollectionId();
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`,
            'X-Sync-Version': '2',
            'X-Browser-Instance-ID': browserInstanceId
        };
        if (collectionId) {
            headers['X-Collection-ID'] = collectionId;
        }
        const response = await fetch(`${API_BASE_URL}/api/v1/sync/status`, {
            method: 'GET',
            headers
        });

        // Handle 401 - user not found or invalid token
        if (response.status === 401) {
            const data = await response.json().catch(() => ({}));
            const code = data?.error?.code;

            // If user not found in database, clear local auth
            if (code === 'USER_NOT_FOUND') {
                console.warn('[Background] User not found in database, clearing local auth');
                await this.storageManager.clearAuth();
            }

            throw new Error(data?.error?.message || 'Authentication failed');
        }

        if (!response.ok) {
            throw new Error('Failed to get sync status');
        }

        const serverStatus = await response.json();
        console.log('Server status:', serverStatus);
        return serverStatus;
    }

    private async maybeNotifySyncStatus(localCount: number, remoteCount: number): Promise<void> {
        const state = await this.getNotificationState();
        const shouldNotifyLocal = localCount > 0 && state.localCount === 0;
        const shouldNotifyRemote = remoteCount > 0 && state.remoteCount === 0;
        console.log('[Notifications] State', { state, localCount, remoteCount, shouldNotifyLocal, shouldNotifyRemote });
        const nextState = {
            localCount: localCount === 0 ? 0 : state.localCount,
            remoteCount: remoteCount === 0 ? 0 : state.remoteCount
        };

        if (shouldNotifyLocal) {
            const message = localCount === 1
                ? 'You have 1 local change ready to sync.'
                : `You have ${localCount} local changes ready to sync.`;
            const notified = await this.showNotification('bookmarx-local-pending', 'BookMarx: Sync needed', message);
            if (notified) {
                nextState.localCount = localCount;
            }
        } else if (localCount > 0) {
            console.log('[Notifications] Local pending already notified; skipping.');
        }

        if (shouldNotifyRemote) {
            const message = remoteCount === 1
                ? '1 change is available from your master collection.'
                : `${remoteCount} changes are available from your master collection.`;
            const notified = await this.showNotification('bookmarx-remote-pending', 'BookMarx: Updates available', message);
            if (notified) {
                nextState.remoteCount = remoteCount;
            }
        } else if (remoteCount > 0) {
            console.log('[Notifications] Remote pending already notified; skipping.');
        }

        if (state.localCount !== nextState.localCount || state.remoteCount !== nextState.remoteCount) {
            await this.setNotificationState(nextState);
        }
    }

    private async getNotificationState(): Promise<{ localCount: number; remoteCount: number; lastNotifiedCollectionUpdatedAt?: number }> {
        return new Promise((resolve) => {
            chrome.storage.local.get('notificationState', (data) => {
                const state = data.notificationState || {};
                resolve({
                    localCount: typeof state.localCount === 'number' ? state.localCount : 0,
                    remoteCount: typeof state.remoteCount === 'number' ? state.remoteCount : 0,
                    lastNotifiedCollectionUpdatedAt: typeof state.lastNotifiedCollectionUpdatedAt === 'number' ? state.lastNotifiedCollectionUpdatedAt : undefined
                });
            });
        });
    }

    private async setNotificationState(state: { localCount: number; remoteCount: number; lastNotifiedCollectionUpdatedAt?: number }): Promise<void> {
        await chrome.storage.local.set({ notificationState: state });
    }

    private async getNotificationPermissionLevel(): Promise<'granted' | 'denied' | 'default'> {
        return new Promise((resolve) => {
            // Firefox doesn't support getPermissionLevel - assume granted if notifications API exists
            if (typeof chrome.notifications.getPermissionLevel !== 'function') {
                resolve('granted');
                return;
            }
            chrome.notifications.getPermissionLevel((level) => resolve(level as 'granted' | 'denied' | 'default'));
        });
    }

    private async showNotification(id: string, title: string, message: string): Promise<boolean> {
        const permission = await this.getNotificationPermissionLevel();
        console.log('[Notifications] Permission', { id, permission, title });
        if (permission === 'denied') {
            console.warn('[Notifications] Permission denied; notification not shown.');
            return false;
        }
        const iconUrl = chrome.runtime.getURL('assets/notification.png');

        const options: chrome.notifications.NotificationOptions<true> = {
            type: 'basic',
            iconUrl,
            title,
            message,
            priority: 0
        };

        // Chrome on Windows suppresses banners for tags already in Action Centre.
        // A new pending episode needs a fresh tag, while state above still prevents
        // repeated alerts on every alarm tick.
        const eventId = `${id}:${crypto.randomUUID()}`;
        const created = await new Promise<boolean>((resolve) => {
            chrome.notifications.create(eventId, options, () => {
                if (chrome.runtime.lastError) {
                    console.warn('Notification error:', chrome.runtime.lastError.message);
                    resolve(false);
                    return;
                }
                resolve(true);
            });
        });
        if (!created) return false;
        await new Promise<void>((resolve) => {
            chrome.notifications.getAll((notifications) => {
                if (chrome.runtime.lastError) {
                    console.warn('Notification cleanup error:', chrome.runtime.lastError.message);
                    resolve();
                    return;
                }
                const oldIds = Object.keys(notifications).filter(notificationId => notificationId !== eventId &&
                    (notificationId === id || notificationId.startsWith(`${id}:`) ||
                        (id === 'bookmarx-remote-pending' && notificationId === 'bookmarx-collection-updated')));
                if (!oldIds.length) { resolve(); return; }
                let remaining = oldIds.length;
                for (const oldId of oldIds) chrome.notifications.clear(oldId, () => {
                    if (chrome.runtime.lastError) console.warn('Notification cleanup error:', chrome.runtime.lastError.message);
                    if (--remaining === 0) resolve();
                });
            });
        });
        return true;
    }

    private async handleInstall(details: chrome.runtime.InstalledDetails): Promise<void> {
        if (details.reason === 'install') {
            // Handle first installation
            await this.handleFirstInstall();
        } else if (details.reason === 'update') {
            // Handle extension update
            await this.handleUpdate(details.previousVersion);
        }
    }

    private async handleFirstInstall(): Promise<void> {
        // Initialize extension data and settings
        await this.storageManager.initialize();

        // For now, just log that installation is complete
        console.log('BookMarx installed successfully');
    }

    private async handleUpdate(previousVersion: string | undefined): Promise<void> {
        // Handle any necessary data migrations
        console.log(`Updated from version ${previousVersion}`);
    }

    private async handleStartup(): Promise<void> {
        // Perform startup tasks
        await this.syncManager.initialize(); // Changed from scheduleSync to initialize
    }
}

// Initialize the background service
const backgroundService = new BackgroundService();

// Export for testing purposes
export default backgroundService;
