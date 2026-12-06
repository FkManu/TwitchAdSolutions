// ==UserScript==
// @name         Free Adv Twitch Script
// @namespace    https://github.com/pixeltris/TwitchAdSolutions
// @version      37.0.11
// @description  Multiple solutions for blocking Twitch ads (vaft)
// @downloadURL  none
// @author       https://github.com/cleanlock/VideoAdBlockForTwitch#credits
// @match        *://*.twitch.tv/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==
/*
 * MIT License
 *
 * Copyright (c) 2020-present TwitchAdSolutions Contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(function() {
    'use strict';
    const vaftBuild = '37.0.11';
    const ourTwitchAdSolutionsVersion = 24;// Used to prevent conflicts with outdated versions of the scripts
    if (typeof window.twitchAdSolutionsVersion !== 'undefined' && window.twitchAdSolutionsVersion >= ourTwitchAdSolutionsVersion) {
        console.log("skipping vaft as there's another script active. ourVersion:" + ourTwitchAdSolutionsVersion + " activeVersion:" + window.twitchAdSolutionsVersion);
        window.twitchAdSolutionsVersion = ourTwitchAdSolutionsVersion;
        return;
    }
    window.twitchAdSolutionsVersion = ourTwitchAdSolutionsVersion;
    function declareOptions(scope) {
        scope.AdSignifier = 'stitched';
        scope.ClientID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
        scope.BackupPlayerTypes = [
            'embed',//Source
            'popout',//Source
            'autoplay',//360p
            //'picture-by-picture-CACHED'//360p (-CACHED is an internal suffix and is removed)
        ];
        scope.FallbackPlayerType = 'embed';
        scope.BackupSearchBudgetMs = 2500;
        scope.BackupUpgradeBudgetMs = 350;
        scope.BackupProfileHedgeDelayMs = 450;
        scope.AdTimelineRewindToleranceMs = 1000;
        scope.AdReturnHoldBudgetMs = 2000;
        scope.ForceAccessTokenPlayerType = 'popout';
        scope.SkipPlayerReloadOnHevc = false;// If true this will skip player reload on streams which have 2k/4k quality (if you enable this and you use the 2k/4k quality setting you'll get error #4000 / #3000 / spinning wheel on chrome based browsers)
        scope.AlwaysReloadPlayerOnAd = false;// Always pause/play when entering/leaving ads
        scope.ReloadPlayerAfterAd = true;// Reset the player after an ad break that changed playback
        scope.PlayerReloadMinimalRequestsTime = 1500;
        scope.HasTriggeredPlayerReload = false;
        scope.StreamInfos = [];
        scope.StreamInfosByUrl = [];
        scope.GQLDeviceID = null;
        scope.ClientVersion = null;
        scope.ClientSession = null;
        scope.ClientIntegrityHeader = null;
        scope.AuthorizationHeader = undefined;
        scope.SimulatedAdsDepth = 0;
        scope.PlayerBufferingFix = true;// If true this will pause/play the player when it gets stuck buffering
        scope.PlayerBufferingDelay = 600;// How often should we check the player state (in milliseconds)
        scope.PlayerBufferingSameStateCount = 3;// How many times of seeing the same player state until we trigger pause/play (it will only trigger it one time until the player state changes again)
        scope.PlayerBufferingDangerZone = 1;// The buffering time left (in seconds) when we should ignore the players playback position in the player state check
        scope.PlayerBufferingDoPlayerReload = false;// If true this will do a player reload instead of pause/play (player reloading is better at fixing the playback issues but it takes slightly longer)
        scope.PlayerBufferingMinRepeatDelay = 8000;// Minimum delay (in milliseconds) between each pause/play (this is to avoid over pressing pause/play when there are genuine buffering problems)
        scope.PlayerBufferingPrerollCheckEnabled = false;// Enable this if you're getting an immediate pause/play/reload as you open a stream (which is causing the stream to take longer to load). One problem with this being true is that it can cause the player to get stuck in some instances requiring the user to press pause/play
        scope.PlayerBufferingPrerollCheckOffset = 5;// How far the stream need to move before doing the buffering mitigation (depends on PlayerBufferingPrerollCheckEnabled being true)
        scope.V2API = false;
        scope.IsAdStrippingEnabled = true;
        scope.AdSegmentCache = new Map();
        scope.AllSegmentsAreAdSegments = false;
    }
    let isActivelyStrippingAds = false;
    let localStorageHookFailed = false;
    const twitchWorkers = [];
    const workerStringConflicts = [
        'twitch',
        'isVariantA'// TwitchNoSub
    ];
    const workerStringAllow = [];
    const workerStringReinsert = [
        'isVariantA',// TwitchNoSub (prior to (0.9))
        'besuper/',// TwitchNoSub (0.9)
        '${patch_url}'// TwitchNoSub (0.9.1)
    ];
    function getCleanWorker(worker) {
        let root = null;
        let parent = null;
        let proto = worker;
        while (proto) {
            const workerString = proto.toString();
            if (workerStringConflicts.some((x) => workerString.includes(x)) && !workerStringAllow.some((x) => workerString.includes(x))) {
                if (parent !== null) {
                    Object.setPrototypeOf(parent, Object.getPrototypeOf(proto));
                }
            } else {
                if (root === null) {
                    root = proto;
                }
                parent = proto;
            }
            proto = Object.getPrototypeOf(proto);
        }
        return root;
    }
    function getWorkersForReinsert(worker) {
        const result = [];
        let proto = worker;
        while (proto) {
            const workerString = proto.toString();
            if (workerStringReinsert.some((x) => workerString.includes(x))) {
                result.push(proto);
            } else {
            }
            proto = Object.getPrototypeOf(proto);
        }
        return result;
    }
    function reinsertWorkers(worker, reinsert) {
        let parent = worker;
        for (let i = 0; i < reinsert.length; i++) {
            Object.setPrototypeOf(reinsert[i], parent);
            parent = reinsert[i];
        }
        return parent;
    }
    function isValidWorker(worker) {
        const workerString = worker.toString();
        return !workerStringConflicts.some((x) => workerString.includes(x))
            || workerStringAllow.some((x) => workerString.includes(x))
            || workerStringReinsert.some((x) => workerString.includes(x));
    }
    function hookWindowWorker() {
        const reinsert = getWorkersForReinsert(window.Worker);
        const newWorker = class Worker extends getCleanWorker(window.Worker) {
            constructor(twitchBlobUrl, options) {
                let isTwitchWorker = false;
                try {
                    isTwitchWorker = new URL(twitchBlobUrl).origin.endsWith('.twitch.tv');
                } catch {}
                if (!isTwitchWorker) {
                    super(twitchBlobUrl, options);
                    return;
                }
                const newBlobStr = `
                    const vaftBuild = ${JSON.stringify(vaftBuild)};
                    const pendingFetchRequests = new Map();
                    ${getMediaSegments.toString()}
                    ${stripAdSegments.toString()}
                    ${getVideoCodecFamily.toString()}
                    ${compareStreamQuality.toString()}
                    ${getStreamForResolution.toString()}
                    ${isPlayableLivePlaylist.toString()}
                    ${getAdResumeWindow.toString()}
                    ${getAdWindowSkew.toString()}
                    ${processM3U8.toString()}
                    ${hookWorkerFetch.toString()}
                    ${declareOptions.toString()}
                    ${getAccessToken.toString()}
                    ${gqlRequest.toString()}
                    ${parseAttributes.toString()}
                    ${getWasmWorkerJs.toString()}
                    ${getServerTimeFromM3u8.toString()}
                    ${replaceServerTimeInM3u8.toString()}
                    const workerString = getWasmWorkerJs('${twitchBlobUrl.replaceAll("'", "%27")}');
                    declareOptions(self);
                    GQLDeviceID = ${GQLDeviceID ? "'" + GQLDeviceID + "'" : null};
                    AuthorizationHeader = ${AuthorizationHeader ? "'" + AuthorizationHeader + "'" : undefined};
                    ClientIntegrityHeader = ${ClientIntegrityHeader ? "'" + ClientIntegrityHeader + "'" : null};
                    ClientVersion = ${ClientVersion ? "'" + ClientVersion + "'" : null};
                    ClientSession = ${ClientSession ? "'" + ClientSession + "'" : null};
                    self.addEventListener('message', function(e) {
                        if (e.data.key == 'UpdateClientVersion') {
                            ClientVersion = e.data.value;
                        } else if (e.data.key == 'UpdateClientSession') {
                            ClientSession = e.data.value;
                        } else if (e.data.key == 'UpdateClientId') {
                            ClientID = e.data.value;
                        } else if (e.data.key == 'UpdateDeviceId') {
                            GQLDeviceID = e.data.value;
                        } else if (e.data.key == 'UpdateClientIntegrityHeader') {
                            ClientIntegrityHeader = e.data.value;
                        } else if (e.data.key == 'UpdateAuthorizationHeader') {
                            AuthorizationHeader = e.data.value;
                        } else if (e.data.key == 'FetchResponse') {
                            const responseData = e.data.value;
                            if (pendingFetchRequests.has(responseData.id)) {
                                const { resolve, reject } = pendingFetchRequests.get(responseData.id);
                                pendingFetchRequests.delete(responseData.id);
                                if (responseData.error) {
                                    reject(new Error(responseData.error));
                                } else {
                                    // Create a Response object from the response data
                                    const response = new Response(responseData.body, {
                                        status: responseData.status,
                                        statusText: responseData.statusText,
                                        headers: responseData.headers
                                    });
                                    resolve(response);
                                }
                            }
                        } else if (e.data.key == 'TriggeredPlayerReload') {
                            HasTriggeredPlayerReload = true;
                        } else if (e.data.key == 'SimulateAds') {
                            SimulatedAdsDepth = e.data.value;
                            console.log('SimulatedAdsDepth: ' + SimulatedAdsDepth);
                        } else if (e.data.key == 'AllSegmentsAreAdSegments') {
                            AllSegmentsAreAdSegments = !AllSegmentsAreAdSegments;
                            console.log('AllSegmentsAreAdSegments: ' + AllSegmentsAreAdSegments);
                        }
                    });
                    hookWorkerFetch();
                    eval(workerString);
                `;
                super(URL.createObjectURL(new Blob([newBlobStr])), options);
                twitchWorkers.push(this);
                this.addEventListener('message', (e) => {
                    if (e.data.key == 'UpdateAdBlockBanner') {
                        if (e.data.hasAds && pendingAdEndReload?.channelName === e.data.channelName) {
                            pendingAdEndReload = null;
                        }
                        updateAdblockBanner(e.data);
                    } else if (e.data.key == 'MeasureAdResume') {
                        measureAdResume();
                    } else if (e.data.key == 'ReloadPlayer') {
                        doTwitchPlayerTask(false, true);
                    } else if (e.data.key == 'ReloadPlayerAfterAd') {
                        reloadPlayerAfterAd(e.data.value);
                    }
                });
                const workerFetchControllers = new Map();
                this.addEventListener('message', async event => {
                    const { key, value } = event.data;
                    if (key === 'CancelFetchRequest') {
                        workerFetchControllers.get(value)?.abort();
                        return;
                    }
                    if (key !== 'FetchRequest') {
                        return;
                    }
                    const controller = new AbortController();
                    workerFetchControllers.set(value.id, controller);
                    try {
                        const responseData = await handleWorkerFetchRequest(value, controller.signal);
                        if (!controller.signal.aborted) {
                            this.postMessage({ key: 'FetchResponse', value: responseData });
                        }
                    } finally {
                        workerFetchControllers.delete(value.id);
                    }
                });
            }
        };
        let workerInstance = reinsertWorkers(newWorker, reinsert);
        Object.defineProperty(window, 'Worker', {
            get: function() {
                return workerInstance;
            },
            set: function(value) {
                if (isValidWorker(value)) {
                    workerInstance = value;
                } else {
                    console.log('Attempt to set twitch worker denied');
                }
            }
        });
    }
    function getWasmWorkerJs(twitchBlobUrl) {
        const req = new XMLHttpRequest();
        req.open('GET', twitchBlobUrl, false);
        req.overrideMimeType("text/javascript");
        req.send();
        return req.responseText;
    }
    function hookWorkerFetch() {
        console.log(`hookWorkerFetch (vaft) build=${vaftBuild}`);
        const realFetch = fetch;
        function getPlaylistErrorName(error) {
            const name = error?.name;
            return typeof name === 'string' && /^(AbortError|NetworkError|RangeError|SyntaxError|TimeoutError|TypeError)$/.test(name) ? name : 'Error';
        }
        async function isCachedVariantAvailable(url) {
            if (!url) {
                return false;
            }
            try {
                const { status } = await realFetch(url);
                if (status === 200) {
                    return true;
                }
                console.warn(`[VAFT] master cache refresh: status=${status}`);
            } catch (error) {
                console.warn(`[VAFT] master cache refresh: error=${getPlaylistErrorName(error)}`);
            }
            return false;
        }
        async function rewritePlaylistResponse(response, playlistType, transform) {
            if (response.status !== 200) {
                return response;
            }
            let phase = 'read';
            try {
                const original = await response.clone().text();
                phase = 'process';
                const rewritten = await transform(original);
                return rewritten === original ? response : new Response(rewritten);
            } catch (error) {
                console.warn(`[VAFT] original playlist returned: type=${playlistType} phase=${phase} error=${getPlaylistErrorName(error)}`);
                return response;
            }
        }
        async function processOrderedMediaPlaylist(url, original, streamInfo, sequence) {
            const isRegistered = () => StreamInfos[streamInfo.ChannelName] === streamInfo && StreamInfosByUrl[url] === streamInfo;
            if (!streamInfo || !isRegistered() || !streamInfo.Urls[url]) {
                return original;
            }
            let latest = streamInfo.LatestMediaRequest;
            if (!latest || sequence > latest.sequence) {
                const hasAds = original.includes(AdSignifier) || SimulatedAdsDepth > 0;
                if (!hasAds && streamInfo.IsShowingAd && !isPlayableLivePlaylist(original)) {
                    // An empty, invalid or ended playlist does not confirm a return to live playback.
                    return original;
                }
                // Repeated ad polls for the same rendition share its running search and deadline.
                if (hasAds && latest?.url === url && latest.searchController) {
                    latest.sequence = sequence;
                    latest.original = original;
                } else {
                    const previous = latest;
                    latest = { url, sequence, original, hasAds, searchController: null, result: null };
                    streamInfo.LatestMediaRequest = latest;
                    previous?.searchController?.abort();
                    latest.result = processM3U8(url, realFetch, streamInfo, latest);
                }
            }
            while (latest?.url === url && isRegistered()) {
                const result = await latest.result.catch(error => {
                    if (latest === streamInfo.LatestMediaRequest && latest.sequence === sequence && isRegistered()) {
                        throw error;
                    }
                    return latest.original;
                });
                if (latest === streamInfo.LatestMediaRequest && isRegistered()) {
                    return result;
                }
                latest = streamInfo.LatestMediaRequest;
            }
            return original;
        }
        fetch = async function(url, options) {
            if (typeof url === 'string') {
                if (AdSegmentCache.has(url)) {
                    return new Promise(function(resolve, reject) {
                        const send = function() {
                            return realFetch('data:video/mp4;base64,AAAAKGZ0eXBtcDQyAAAAAWlzb21tcDQyZGFzaGF2YzFpc282aGxzZgAABEltb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAYagAAAAAAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAABqHRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAURtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAALuAAAAAAFXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAADvbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAACzc3RibAAAAGdzdHNkAAAAAAAAAAEAAABXbXA0YQAAAAAAAAABAAAAAAAAAAAAAgAQAAAAALuAAAAAAAAzZXNkcwAAAAADgICAIgABAASAgIAUQBUAAAAAAAAAAAAAAAWAgIACEZAGgICAAQIAAAAQc3R0cwAAAAAAAAAAAAAAEHN0c2MAAAAAAAAAAAAAABRzdHN6AAAAAAAAAAAAAAAAAAAAEHN0Y28AAAAAAAAAAAAAAeV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAoAAAAFoAAAAAAGBbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAA9CQAAAAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABLG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAOxzdGJsAAAAoHN0c2QAAAAAAAAAAQAAAJBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAoABaABIAAAASAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAOmF2Y0MBTUAe/+EAI2dNQB6WUoFAX/LgLUBAQFAAAD6AAA6mDgAAHoQAA9CW7y4KAQAEaOuPIAAAABBzdHRzAAAAAAAAAAAAAAAQc3RzYwAAAAAAAAAAAAAAFHN0c3oAAAAAAAAAAAAAAAAAAAAQc3RjbwAAAAAAAAAAAAAASG12ZXgAAAAgdHJleAAAAAAAAAABAAAAAQAAAC4AAAAAAoAAAAAAACB0cmV4AAAAAAAAAAIAAAABAACCNQAAAAACQAAA', options).then(function(response) {
                                resolve(response);
                            })['catch'](function(err) {
                                reject(err);
                            });
                        };
                        send();
                    });
                }
                url = url.trimEnd();
                const mediaStream = StreamInfosByUrl[url];
                if (mediaStream || url.endsWith('m3u8')) {
                    const sequence = mediaStream ? ++mediaStream.MediaRequestSequence : 0;
                    const response = await realFetch(url, options);
                    return rewritePlaylistResponse(response, 'media', (text) => processOrderedMediaPlaylist(url, text, mediaStream, sequence));
                } else if (url.includes('/channel/hls/') && !url.includes('picture-by-picture')) {
                    V2API = url.includes('/api/v2/');
                    const channelName = (new URL(url)).pathname.match(/([^\/]+)(?=\.\w+$)/)[0];
                    if (ForceAccessTokenPlayerType) {
                        // parent_domains is used to determine if the player is embeded and stripping it gets rid of fake ads
                        const tempUrl = new URL(url);
                        tempUrl.searchParams.delete('parent_domains');
                        url = tempUrl.toString();
                    }
                    const response = await realFetch(url, options);
                    return rewritePlaylistResponse(response, 'master', async function(encodingsM3u8) {
                        const serverTime = getServerTimeFromM3u8(encodingsM3u8);
                        let streamInfo = StreamInfos[channelName];
                        if (streamInfo?.EncodingsM3U8 != null && !(await isCachedVariantAvailable(streamInfo.ResolutionList[0]?.Url))) {
                            // The cached encodings are dead (the stream probably restarted)
                            streamInfo = null;
                        }
                        if (streamInfo == null || streamInfo.EncodingsM3U8 == null) {
                            streamInfo = {
                                ChannelName: channelName,
                                IsShowingAd: false,
                                LastPlayerReload: 0,
                                EncodingsM3U8: encodingsM3u8,
                                ModifiedM3U8: null,
                                IsUsingModifiedM3U8: false,
                                UsherParams: (new URL(url)).search,
                                RequestedAds: new Set(),
                                Urls: [],// xxx.m3u8 -> { Resolution: "284x160", FrameRate: 30.0 }
                                ResolutionList: [],
                                BackupEncodingsM3U8Cache: [],
                                ActiveBackupVariant: null,
                                PreferredBackupProfile: null,
                                AdPlaybackChanged: false,
                                MediaRequestSequence: 0,
                                LatestMediaRequest: null,
                                LastBackupWindow: null,
                                LastCleanBackup: null,
                                AdReturnHoldStartedAt: null,
                                IsMidroll: false,
                                IsStrippingAdSegments: false,
                                NumStrippedAdSegments: 0
                            };
                            const lines = encodingsM3u8.replaceAll('\r', '').split('\n');
                            const variantUrls = [];
                            for (let i = 0; i < lines.length - 1; i++) {
                                if (lines[i].startsWith('#EXT-X-STREAM-INF') && lines[i + 1].includes('.m3u8')) {
                                    const attributes = parseAttributes(lines[i]);
                                    const resolution = attributes['RESOLUTION'];
                                    if (resolution) {
                                        const codecs = attributes['CODECS'];
                                        const resolutionInfo = {
                                            Resolution: resolution,
                                            FrameRate: attributes['FRAME-RATE'],
                                            Codecs: typeof codecs === 'string' ? codecs : '',
                                            Url: lines[i + 1]
                                        };
                                        streamInfo.Urls[lines[i + 1]] = resolutionInfo;
                                        streamInfo.ResolutionList.push(resolutionInfo);
                                    }
                                    variantUrls.push(lines[i + 1]);
                                }
                            }
                            const nonHevcResolutionList = streamInfo.ResolutionList.filter((element) => element.Codecs.startsWith('avc') || element.Codecs.startsWith('av0'));
                            if (AlwaysReloadPlayerOnAd || (nonHevcResolutionList.length > 0 && streamInfo.ResolutionList.some((element) => element.Codecs.startsWith('hev') || element.Codecs.startsWith('hvc')) && !SkipPlayerReloadOnHevc)) {
                                if (nonHevcResolutionList.length > 0) {
                                    for (let i = 0; i < lines.length - 1; i++) {
                                        if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
                                            const resSettings = parseAttributes(lines[i].substring(lines[i].indexOf(':') + 1));
                                            const oldCodecs = resSettings['CODECS'];
                                            const oldResolution = resSettings['RESOLUTION'];
                                            if (typeof oldCodecs === 'string' && typeof oldResolution === 'string' && (oldCodecs.startsWith('hev') || oldCodecs.startsWith('hvc'))) {
                                                const [targetWidth, targetHeight] = oldResolution.split('x').map(Number);
                                                const newResolutionInfo = nonHevcResolutionList.sort((a, b) => {
                                                    // TODO: Take into account 'Frame-Rate' when sorting (i.e. 1080p60 vs 1080p30)
                                                    const [streamWidthA, streamHeightA] = a.Resolution.split('x').map(Number);
                                                    const [streamWidthB, streamHeightB] = b.Resolution.split('x').map(Number);
                                                    return Math.abs((streamWidthA * streamHeightA) - (targetWidth * targetHeight)) - Math.abs((streamWidthB * streamHeightB) - (targetWidth * targetHeight));
                                                })[0];
                                                console.log('ModifiedM3U8 swap ' + oldCodecs + ' to ' + newResolutionInfo.Codecs + ' oldRes:' + oldResolution + ' newRes:' + newResolutionInfo.Resolution);
                                                lines[i] = lines[i].replace(/CODECS="[^"]+"/, `CODECS="${newResolutionInfo.Codecs}"`);
                                                lines[i + 1] = newResolutionInfo.Url + ' '.repeat(i + 1);// The stream doesn't load unless each url line is unique
                                            }
                                        }
                                    }
                                }
                                if (nonHevcResolutionList.length > 0 || AlwaysReloadPlayerOnAd) {
                                    streamInfo.ModifiedM3U8 = lines.join('\n');
                                }
                            }
                            const replacedStream = StreamInfos[channelName];
                            StreamInfos[channelName] = streamInfo;
                            for (const variantUrl of variantUrls) {
                                StreamInfosByUrl[variantUrl] = streamInfo;
                            }
                            replacedStream?.LatestMediaRequest?.searchController?.abort();
                        }
                        streamInfo.LastPlayerReload = Date.now();
                        return replaceServerTimeInM3u8(streamInfo.IsUsingModifiedM3U8 ? streamInfo.ModifiedM3U8 : streamInfo.EncodingsM3U8, serverTime);
                    });
                }
            }
            return realFetch.apply(this, arguments);
        };
    }
    function getServerTimeFromM3u8(encodingsM3u8) {
        if (V2API) {
            const matches = encodingsM3u8.match(/#EXT-X-SESSION-DATA:DATA-ID="SERVER-TIME",VALUE="([^"]+)"/);
            return matches?.[1] ?? null;
        }
        const matches = encodingsM3u8.match('SERVER-TIME="([0-9.]+)"');
        return matches?.[1] ?? null;
    }
    function replaceServerTimeInM3u8(encodingsM3u8, newServerTime) {
        if (V2API) {
            return newServerTime ? encodingsM3u8.replace(/(#EXT-X-SESSION-DATA:DATA-ID="SERVER-TIME",VALUE=")[^"]+(")/, `$1${newServerTime}$2`) : encodingsM3u8;
        }
        return newServerTime ? encodingsM3u8.replace(new RegExp('(SERVER-TIME=")[0-9.]+"'), `SERVER-TIME="${newServerTime}"`) : encodingsM3u8;
    }
    function getMediaSegments(playlist) {
        const segments = [];
        let title = null;
        let gap = false;
        for (const rawLine of playlist.split('\n')) {
            const line = rawLine.trim();
            if (line.startsWith('#EXTINF:')) {
                const comma = line.indexOf(',');
                title = comma < 0 ? '' : line.slice(comma + 1).trim();
            } else if (line === '#EXT-X-GAP') {
                gap = true;
            } else if (line && !line.startsWith('#')) {
                if (title !== null) {
                    segments.push({ url: line, live: title.startsWith('live') && !gap });
                }
                title = null;
                gap = false;
            }
        }
        return segments;
    }
    function stripAdSegments(textStr, stripAllSegments, streamInfo, segments) {
        let hasStrippedAdSegments = textStr.includes(AdSignifier);
        const now = Date.now();
        for (const segment of segments) {
            if (segment.live && !stripAllSegments) {
                AdSegmentCache.delete(segment.url);
                continue;
            }
            if (!AdSegmentCache.has(segment.url)) {
                streamInfo.NumStrippedAdSegments++;
            }
            AdSegmentCache.set(segment.url, now);
            hasStrippedAdSegments = true;
        }
        const lines = textStr.replaceAll('\r', '').split('\n');
        if (hasStrippedAdSegments) {
            for (let i = 0; i < lines.length; i++) {
                // No low latency during ads (otherwise it's possible for the player to prefetch and display ad segments)
                if (lines[i].startsWith('#EXT-X-TWITCH-PREFETCH:')) {
                    lines[i] = '';
                }
            }
        } else {
            streamInfo.NumStrippedAdSegments = 0;
        }
        streamInfo.IsStrippingAdSegments = hasStrippedAdSegments;
        AdSegmentCache.forEach((value, key, map) => {
            if (value < Date.now() - 120000) {
                map.delete(key);
            }
        });
        return lines.join('\n');
    }
    function getVideoCodecFamily(codecs) {
        const family = codecs.match(/(?:^|,)\s*(avc|hev|hvc|av01|vp09)/i)?.[1].toLowerCase();
        return family === 'hvc' ? 'hev' : family;
    }
    function compareStreamQuality(a, b) {
        return a.pixels - b.pixels || a.frameRate - b.frameRate || a.bandwidth - b.bandwidth;
    }
    function getStreamForResolution(encodingsM3u8, resolutionInfo) {
        const encodingsLines = encodingsM3u8.replaceAll('\r', '').split('\n');
        const [targetWidth, targetHeight] = String(resolutionInfo.Resolution).split('x').map(Number);
        const targetFrameRate = Number(resolutionInfo.FrameRate) || 0;
        const frameRateTolerance = 0.1; // Treat rates such as 59.94 and 60 as equivalent.
        const targetCodec = getVideoCodecFamily(resolutionInfo.Codecs);
        const variantTag = '#EXT-X-STREAM-INF:';
        let best = null;
        for (let i = 0; i < encodingsLines.length - 1; i++) {
            const url = encodingsLines[i + 1].trim();
            if (!encodingsLines[i].startsWith(variantTag) || url.startsWith('#') || !url.includes('.m3u8')) {
                continue;
            }
            const attributes = parseAttributes(encodingsLines[i].slice(variantTag.length));
            const resolution = String(attributes.RESOLUTION ?? '');
            const [width, height] = resolution.split('x').map(Number);
            if (!(width > 0 && height > 0 && width <= targetWidth && height <= targetHeight)) {
                continue;
            }
            const frameRate = Number(attributes['FRAME-RATE']) || 0;
            const codec = getVideoCodecFamily(String(attributes.CODECS ?? ''));
            if ((targetFrameRate && frameRate - targetFrameRate > frameRateTolerance) || (targetCodec && codec && codec !== targetCodec)) {
                continue;
            }
            const variant = {
                url,
                resolution,
                frameRate,
                pixels: width * height,
                bandwidth: Number(attributes.BANDWIDTH) || 0,
                matchesCurrentQuality: width === targetWidth && height === targetHeight && (!targetFrameRate || Math.abs(frameRate - targetFrameRate) <= frameRateTolerance)
            };
            if (!best || compareStreamQuality(variant, best) > 0) {
                best = variant;
            }
        }
        return best;
    }
    function isPlayableLivePlaylist(text) {
        const lines = text?.trim().split(/\r?\n/);
        if (lines?.[0].trimEnd() !== '#EXTM3U' || lines.some(line => line.trim() === '#EXT-X-ENDLIST')) {
            return false;
        }
        let hasSegmentTag = false;
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (line.startsWith('#EXTINF:')) {
                hasSegmentTag = true;
            } else if (line.startsWith('#EXT-X-PART:') && /(?:^|,)\s*URI="[^"]+"/.test(line.slice('#EXT-X-PART:'.length))) {
                return true;
            } else if (hasSegmentTag && line && !line.startsWith('#')) {
                return true;
            }
        }
        return false;
    }
    function getAdResumeWindow(playlist) {
        const sequence = Number(playlist.match(/^#EXT-X-MEDIA-SEQUENCE:(\d+)\s*$/m)?.[1]);
        const unknown = { sequence: Number.isSafeInteger(sequence) ? sequence : null, startMs: null, endMs: null };
        let durationMs = 0;
        let largestSegmentMs = 0;
        let startMs = null;
        let segmentDurationMs = null;
        let programTimeMs = null;
        const dateTag = '#EXT-X-PROGRAM-DATE-TIME:';
        for (const rawLine of playlist.split('\n')) {
            const line = rawLine.trim();
            if (line === '#EXT-X-DISCONTINUITY' || line === '#EXT-X-GAP') {
                return unknown;
            }
            if (line.startsWith(dateTag)) {
                const value = line.slice(dateTag.length);
                programTimeMs = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN;
                if (!Number.isFinite(programTimeMs)) {
                    return unknown;
                }
            } else if (line.startsWith('#EXTINF:')) {
                const milliseconds = 1000 * Number(line.slice('#EXTINF:'.length).split(',')[0]);
                if (segmentDurationMs !== null || !Number.isFinite(milliseconds) || milliseconds <= 0) {
                    return unknown;
                }
                segmentDurationMs = milliseconds;
            } else if (line && !line.startsWith('#')) {
                if (segmentDurationMs === null) {
                    return unknown;
                }
                if (programTimeMs !== null) {
                    const anchoredStartMs = programTimeMs - durationMs;
                    if (startMs !== null && Math.abs(startMs - anchoredStartMs) > 50) {
                        return unknown;
                    }
                    startMs ??= anchoredStartMs;
                }
                durationMs += segmentDurationMs;
                largestSegmentMs = Math.max(largestSegmentMs, segmentDurationMs);
                segmentDurationMs = null;
                programTimeMs = null;
            }
        }
        return startMs === null || segmentDurationMs !== null
            ? unknown
            : { ...unknown, startMs, endMs: startMs + durationMs, largestSegmentMs };
    }
    function getAdWindowSkew(reference, candidate) {
        if (reference?.endMs == null || candidate?.endMs == null) {
            return null;
        }
        return {
            behindMs: Math.round(reference.endMs - candidate.endMs),
            aheadGapMs: Math.round(candidate.startMs - reference.endMs),
            toleranceMs: Math.min(4000, Math.max(1500, Math.round(Math.max(reference.largestSegmentMs, candidate.largestSegmentMs) + 250)))
        };
    }
    async function processM3U8(url, realFetch, streamInfo, request) {
        let textStr = request.original;
        let keepNativePlayback = false;
        if (HasTriggeredPlayerReload) {
            HasTriggeredPlayerReload = false;
            streamInfo.LastPlayerReload = Date.now();
        }
        if (request.hasAds) {
            const selectionStarted = Date.now();
            streamInfo.IsMidroll = textStr.includes('"MIDROLL"') || textStr.includes('"midroll"');
            if (!streamInfo.IsShowingAd) {
                streamInfo.IsShowingAd = true;
                postMessage({
                    key: 'UpdateAdBlockBanner',
                    channelName: streamInfo.ChannelName,
                    isMidroll: streamInfo.IsMidroll,
                    hasAds: streamInfo.IsShowingAd,
                    isStrippingAdSegments: false
                });
            }
            if (!streamInfo.IsMidroll) {
                const lines = textStr.replaceAll('\r', '').split('\n');
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    if (line.startsWith('#EXTINF') && lines.length > i + 1) {
                        if (!line.includes(',live') && !streamInfo.RequestedAds.has(lines[i + 1])) {
                            // Only request one .ts file per .m3u8 request to avoid making too many requests
                            //console.log('Fetch ad .ts file');
                            streamInfo.RequestedAds.add(lines[i + 1]);
                            fetch(lines[i + 1]).then((response)=>{response.blob()});
                            break;
                        }
                    }
                }
            }
            const currentResolution = streamInfo.Urls[url];
            const isHevc = currentResolution.Codecs.startsWith('hev') || currentResolution.Codecs.startsWith('hvc');
            const stripHevc = Boolean(isHevc && streamInfo.ModifiedM3U8);
            const stripAllSegments = stripHevc || AllSegmentsAreAdSegments;
            if (((isHevc && !SkipPlayerReloadOnHevc) || AlwaysReloadPlayerOnAd) && streamInfo.ModifiedM3U8 && !streamInfo.IsUsingModifiedM3U8) {
                streamInfo.IsUsingModifiedM3U8 = true;
                streamInfo.LastPlayerReload = Date.now();
                postMessage({
                    key: 'ReloadPlayer'
                });
            }
            let backup = null;
            let fallback = null;
            let profilesTried = 0;
            let behindWindows = 0;
            let aheadWindows = 0;
            let timedOriginal;
            let originalWindow;
            const minPreferredBackupPixels = 1280 * 720;
            const searchController = new AbortController();
            request.searchController = searchController;
            const { signal } = searchController;
            let deadlineReached = false;
            function endSearchAtDeadline() {
                deadlineReached = true;
                searchController.abort();
            }
            const searchTimer = setTimeout(endSearchAtDeadline, BackupSearchBudgetMs);
            let upgradeTimer;
            function keepCleanBackup(candidate) {
                if (backup && compareStreamQuality(candidate.variant, backup.variant) <= 0) {
                    return;
                }
                if (!backup && !candidate.variant.matchesCurrentQuality) {
                    upgradeTimer = setTimeout(endSearchAtDeadline, BackupUpgradeBudgetMs);
                }
                backup = candidate;
                if (candidate.variant.matchesCurrentQuality) {
                    searchController.abort();
                }
            }
            async function readBackupPlaylist(variant, requestSignal) {
                const response = variant ? await realFetch(variant.url, { signal: requestSignal }) : null;
                if (response?.status !== 200 || requestSignal.aborted) {
                    return null;
                }
                const text = await response.text();
                if (requestSignal.aborted || !isPlayableLivePlaylist(text)) {
                    return null;
                }
                if (timedOriginal !== request.original) {
                    timedOriginal = request.original;
                    originalWindow = getAdResumeWindow(timedOriginal);
                }
                const window = getAdResumeWindow(text);
                const vsOriginal = getAdWindowSkew(originalWindow, window);
                const vsPrevious = getAdWindowSkew(streamInfo.LastCleanBackup?.url === url ? streamInfo.LastBackupWindow : null, window);
                if (vsOriginal?.behindMs > vsOriginal?.toleranceMs || vsPrevious?.behindMs > AdTimelineRewindToleranceMs) {
                    behindWindows++;
                    return null;
                }
                if (vsOriginal?.aheadGapMs > vsOriginal?.toleranceMs) {
                    aheadWindows++;
                    return null;
                }
                return { text, window };
            }
            // During reloads, try each player type once before retrying on the next playlist request.
            const attemptsPerPlayer = streamInfo.LastPlayerReload > Date.now() - PlayerReloadMinimalRequestsTime ? 1 : 2;
            async function probeProfile(playerTypeIndex) {
                profilesTried++;
                const playerType = BackupPlayerTypes[playerTypeIndex];
                const realPlayerType = playerType.replace('-CACHED', '');
                const isFullyCachedPlayerType = playerType != realPlayerType;
                for (let i = 0; !signal.aborted && i < attemptsPerPlayer; i++) {
                    // This caches the m3u8 if it doesn't have ads. If the already existing cache has ads it fetches a new version (second loop)
                    let isFreshM3u8 = false;
                    let encodingsM3u8 = streamInfo.BackupEncodingsM3U8Cache[playerType];
                    if (!encodingsM3u8) {
                        isFreshM3u8 = true;
                        try {
                            const accessTokenResponse = await getAccessToken(streamInfo.ChannelName, realPlayerType, signal);
                            if (accessTokenResponse.status === 200 && !signal.aborted) {
                                const accessToken = await accessTokenResponse.json();
                                if (signal.aborted) {
                                    break;
                                }
                                const urlInfo = new URL('https://usher.ttvnw.net/api/' + (V2API ? 'v2/' : '') + 'channel/hls/' + streamInfo.ChannelName + '.m3u8' + streamInfo.UsherParams);
                                urlInfo.searchParams.set('sig', accessToken.data.streamPlaybackAccessToken.signature);
                                urlInfo.searchParams.set('token', accessToken.data.streamPlaybackAccessToken.value);
                                const encodingsM3u8Response = await realFetch(urlInfo.href, { signal });
                                if (encodingsM3u8Response.status === 200) {
                                    encodingsM3u8 = await encodingsM3u8Response.text();
                                    if (signal.aborted) {
                                        break;
                                    }
                                    streamInfo.BackupEncodingsM3U8Cache[playerType] = encodingsM3u8;
                                }
                            }
                        } catch (err) {}
                    }
                    if (!signal.aborted && encodingsM3u8) {
                        try {
                            const variant = getStreamForResolution(encodingsM3u8, currentResolution);
                            if (variant && backup && compareStreamQuality(variant, backup.variant) <= 0) {
                                break;
                            }
                            const media = await readBackupPlaylist(variant, signal);
                            if (media) {
                                const candidate = { playerType, variant, ...media };
                                if (!media.text.includes(AdSignifier) && (SimulatedAdsDepth == 0 || playerTypeIndex >= SimulatedAdsDepth - 1)) {
                                    keepCleanBackup(candidate);
                                    break;
                                }
                                const isFallbackProfile = playerType === FallbackPlayerType || (!fallback && playerTypeIndex === BackupPlayerTypes.length - 1);
                                if (isFallbackProfile && (stripAllSegments || !IsAdStrippingEnabled || getMediaSegments(media.text).at(-1)?.live)) {
                                    fallback = candidate;
                                }
                                if (isFullyCachedPlayerType) {
                                    break;
                                }
                            }
                        } catch (err) {}
                    }
                    if (signal.aborted) {
                        break;
                    }
                    streamInfo.BackupEncodingsM3U8Cache[playerType] = null;
                    if (isFreshM3u8) {
                        break;
                    }
                }
            }
            function waitForProbe(active, canHedge) {
                return new Promise(resolve => {
                    let timer;
                    const wake = () => {
                        clearTimeout(timer);
                        signal.removeEventListener('abort', wake);
                        resolve();
                    };
                    signal.addEventListener('abort', wake, { once: true });
                    if (canHedge) {
                        timer = setTimeout(wake, BackupProfileHedgeDelayMs);
                    }
                    for (const probe of active) {
                        probe.then(wake, wake);
                    }
                });
            }
            try {
                const preferred = streamInfo.PreferredBackupProfile;
                const cachedMaster = BackupPlayerTypes.indexOf(preferred) > 0 ? streamInfo.BackupEncodingsM3U8Cache[preferred] : null;
                const preferredVariant = cachedMaster && SimulatedAdsDepth === 0 ? getStreamForResolution(cachedMaster, currentResolution) : null;
                if (preferredVariant?.pixels >= minPreferredBackupPixels) {
                    // Give the active HD stream one short cached probe before trying the ordinary fallback order.
                    const probe = new AbortController();
                    const abortProbe = () => probe.abort();
                    const probeTimer = setTimeout(abortProbe, BackupUpgradeBudgetMs);
                    signal.addEventListener('abort', abortProbe, { once: true });
                    profilesTried++;
                    try {
                        const media = await readBackupPlaylist(preferredVariant, probe.signal);
                        if (media && !media.text.includes(AdSignifier)) {
                            keepCleanBackup({ playerType: preferred, variant: preferredVariant, ...media });
                        }
                    } catch (err) {} finally {
                        signal.removeEventListener('abort', abortProbe);
                        clearTimeout(probeTimer);
                    }
                }
                const active = new Set();
                let nextProfile = 0;
                function startProfile() {
                    const probe = probeProfile(nextProfile++).finally(() => active.delete(probe));
                    active.add(probe);
                }
                // A slow profile must leave room for a second probe within the same budget.
                while (!signal.aborted && (active.size || nextProfile < BackupPlayerTypes.length)) {
                    if (!active.size) {
                        startProfile();
                    }
                    await waitForProbe(active, active.size < 2 && nextProfile < BackupPlayerTypes.length);
                    if (!signal.aborted && active.size < 2 && nextProfile < BackupPlayerTypes.length) {
                        startProfile();
                    }
                }
            } finally {
                clearTimeout(searchTimer);
                clearTimeout(upgradeTimer);
                request.searchController = null;
            }
            if (streamInfo.LatestMediaRequest !== request || StreamInfos[streamInfo.ChannelName] !== streamInfo || StreamInfosByUrl[url] !== streamInfo) {
                return request.original;
            }
            textStr = request.original;
            const selected = backup ?? fallback;
            streamInfo.PreferredBackupProfile = backup?.variant.pixels >= minPreferredBackupPixels ? backup.playerType : null;
            streamInfo.LastBackupWindow = selected?.window ?? null;
            streamInfo.LastCleanBackup = backup && !stripAllSegments ? { url, text: backup.text } : null;
            let label = 'original';
            if (selected) {
                textStr = selected.text;
                const fps = selected.variant.frameRate ? ` @ ${selected.variant.frameRate} fps` : '';
                label = `${selected.playerType}, ${selected.variant.resolution}${fps}`;
            }
            const segments = getMediaSegments(textStr);
            keepNativePlayback = !selected && IsAdStrippingEnabled && !stripAllSegments && !segments.at(-1)?.live;
            const reason = backup?.variant.matchesCurrentQuality ? 'matched-quality'
                : backup ? 'lower-quality'
                : fallback ? 'fallback-profile'
                : keepNativePlayback ? 'native-playback' : 'no-usable-variant';
            const decision = `${label}, ${reason}, ${deadlineReached}, ${behindWindows}, ${aheadWindows}`;
            if (streamInfo.ActiveBackupVariant !== decision) {
                streamInfo.ActiveBackupVariant = decision;
                const targetResolution = /^\d+x\d+$/.test(currentResolution.Resolution) ? currentResolution.Resolution : 'unknown';
                const targetFps = Number(currentResolution.FrameRate) || 'unknown';
                const elapsedMs = Math.max(0, Date.now() - selectionStarted);
                const adKind = streamInfo.IsMidroll ? 'midroll ads' : 'ads';
                const diagnostics = [
                    `target=${targetResolution}`,
                    `targetFps=${targetFps}`,
                    `reason=${reason}`,
                    `profiles=${profilesTried}`,
                    `elapsedMs=${elapsedMs}`,
                    `deadline=${deadlineReached}`
                ];
                const action = keepNativePlayback ? 'Keeping original playback during' : 'Blocking';
                console.log(`${action} ${adKind} (${label}) [VAFT] ${diagnostics.join(' ')}`);
                if (behindWindows || aheadWindows) {
                    console.log(`[VAFT] backup timeline rejected: behind=${behindWindows} ahead=${aheadWindows}`);
                }
            }
            if (stripHevc || (IsAdStrippingEnabled && !keepNativePlayback && (!backup || stripAllSegments))) {
                textStr = stripAdSegments(textStr, stripAllSegments, streamInfo, segments);
            } else {
                for (const segment of segments) {
                    AdSegmentCache.delete(segment.url);
                }
                streamInfo.IsStrippingAdSegments = false;
                streamInfo.NumStrippedAdSegments = 0;
            }
            streamInfo.AdPlaybackChanged ||= Boolean(selected || streamInfo.NumStrippedAdSegments || textStr !== request.original);
        } else if (streamInfo.IsShowingAd) {
            const backupWindow = streamInfo.LastBackupWindow;
            const liveWindow = backupWindow && getAdResumeWindow(textStr);
            const skew = getAdWindowSkew(backupWindow, liveWindow);
            const cleanBackup = streamInfo.LastCleanBackup;
            if (cleanBackup?.url === url && skew?.behindMs > AdTimelineRewindToleranceMs) {
                const now = Date.now();
                if (streamInfo.AdReturnHoldStartedAt === null) {
                    streamInfo.AdReturnHoldStartedAt = now;
                    console.log(`[VAFT] live timeline: action=hold reason=stale-live behindMs=${skew.behindMs}`);
                }
                if (now - streamInfo.AdReturnHoldStartedAt < AdReturnHoldBudgetMs) {
                    return cleanBackup.text;
                }
                console.log(`[VAFT] live timeline: action=resume reason=hold-expired behindMs=${skew.behindMs}`);
            } else if (streamInfo.AdReturnHoldStartedAt !== null) {
                const reason = !skew ? 'clock-unavailable' : cleanBackup?.url !== url ? 'rendition-changed' : 'caught-up';
                console.log(`[VAFT] live timeline: action=resume reason=${reason}`);
            }
            const reloadReason = streamInfo.IsUsingModifiedM3U8 ? 'modified-master'
                : ReloadPlayerAfterAd && streamInfo.AdPlaybackChanged ? 'ad-playback-changed' : null;
            streamInfo.IsShowingAd = false;
            streamInfo.IsStrippingAdSegments = false;
            streamInfo.NumStrippedAdSegments = 0;
            streamInfo.ActiveBackupVariant = null;
            streamInfo.PreferredBackupProfile = null;
            streamInfo.AdPlaybackChanged = false;
            streamInfo.LastBackupWindow = null;
            streamInfo.LastCleanBackup = null;
            streamInfo.AdReturnHoldStartedAt = null;
            streamInfo.IsUsingModifiedM3U8 = false;
            const resume = reloadReason ? `reload reason=${reloadReason}` : 'direct';
            console.log(`Finished blocking ads [VAFT] resume=${resume}`);
            if (backupWindow) {
                const hasClock = backupWindow.startMs !== null && liveWindow.startMs !== null;
                const overlapMs = hasClock ? Math.max(0, Math.round(Math.min(backupWindow.endMs, liveWindow.endMs) - Math.max(backupWindow.startMs, liveWindow.startMs))) : 'unknown';
                const edgeDeltaMs = hasClock ? Math.round(liveWindow.endMs - backupWindow.endMs) : 'unknown';
                console.log(`[VAFT] ad return timeline: backupSequence=${backupWindow.sequence ?? 'unknown'} liveSequence=${liveWindow.sequence ?? 'unknown'} overlapMs=${overlapMs} edgeDeltaMs=${edgeDeltaMs}`);
            }
            if (reloadReason) {
                postMessage({ key: 'ReloadPlayerAfterAd', value: streamInfo.ChannelName });
            } else if (backupWindow) {
                postMessage({ key: 'MeasureAdResume' });
            }
        }
        postMessage({
            key: 'UpdateAdBlockBanner',
            channelName: streamInfo.ChannelName,
            isMidroll: streamInfo.IsMidroll,
            hasAds: streamInfo.IsShowingAd && !keepNativePlayback,
            isStrippingAdSegments: streamInfo.IsStrippingAdSegments,
            numStrippedAdSegments: streamInfo.NumStrippedAdSegments
        });
        return textStr;
    }
    function parseAttributes(str) {
        return Object.fromEntries(
            str.split(/(?:^|,)((?:[^=]*)=(?:"[^"]*"|[^,]*))/)
            .filter(Boolean)
            .map(x => {
                const idx = x.indexOf('=');
                const key = x.substring(0, idx);
                const value = x.substring(idx + 1);
                const num = Number(value);
                return [key, Number.isNaN(num) ? value.startsWith('"') ? JSON.parse(value) : value : num];
            }));
    }
    function getAccessToken(channelName, playerType, signal) {
        const body = {
            operationName: 'PlaybackAccessToken',
            variables: {
                isLive: true,
                login: channelName,
                isVod: false,
                vodID: "",
                playerType: playerType,
                platform: playerType == 'autoplay' ? 'android' : 'web'
            },
            extensions: {
                persistedQuery: {
                    version:1,
                    sha256Hash:"ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9"
                }
            }
        };
        return gqlRequest(body, signal);
    }
    function gqlRequest(body, signal) {
        if (!GQLDeviceID) {
            GQLDeviceID = '';
            const dcharacters = 'abcdefghijklmnopqrstuvwxyz0123456789';
            const dcharactersLength = dcharacters.length;
            for (let i = 0; i < 32; i++) {
                GQLDeviceID += dcharacters.charAt(Math.floor(Math.random() * dcharactersLength));
            }
        }
        let headers = {
            'Client-ID': ClientID,
            'X-Device-Id': GQLDeviceID,
            'Authorization': AuthorizationHeader,
            ...(ClientIntegrityHeader && {'Client-Integrity': ClientIntegrityHeader}),
            ...(ClientVersion && {'Client-Version': ClientVersion}),
            ...(ClientSession && {'Client-Session-Id': ClientSession})
        };
        return new Promise((resolve, reject) => {
            if (signal.aborted) {
                reject(signal.reason);
                return;
            }
            const requestId = Math.random().toString(36).substring(2, 15);
            const fetchRequest = {
                id: requestId,
                url: 'https://gql.twitch.tv/gql',
                options: {
                    method: 'POST',
                    body: JSON.stringify(body),
                    headers
                }
            };
            const onAbort = () => {
                pendingFetchRequests.delete(requestId);
                postMessage({ key: 'CancelFetchRequest', value: requestId });
                reject(signal.reason);
            };
            const settle = complete => value => {
                signal.removeEventListener('abort', onAbort);
                complete(value);
            };
            signal.addEventListener('abort', onAbort, { once: true });
            pendingFetchRequests.set(requestId, { resolve: settle(resolve), reject: settle(reject) });
            postMessage({
                key: 'FetchRequest',
                value: fetchRequest
            });
        });
    }
    let playerForMonitoringBuffering = null;
    const nativeHiddenGetter = document.__lookupGetter__('hidden');
    let pendingAdEndReload = null;
    let lastAdEndReload = null;
    function isPageHidden() {
        return nativeHiddenGetter ? nativeHiddenGetter.call(document) : document.hidden;
    }
    function reloadPlayerAfterAd(channelName) {
        const location = document.location;
        const pageChannel = location.pathname?.match(/^\/(?:popout\/|embed\/)?([a-z\d_]+)\/?$/i)?.[1];
        if (pageChannel && pageChannel.toLowerCase() !== channelName.toLowerCase()) {
            return;
        }
        const now = Date.now();
        if (lastAdEndReload?.channelName === channelName && lastAdEndReload.href === location.href && now - lastAdEndReload.at < PlayerReloadMinimalRequestsTime) {
            return;
        }
        if (pendingAdEndReload?.channelName === channelName && pendingAdEndReload.href === location.href) {
            return;
        }
        const request = { channelName, href: location.href, retries: 0, retryScheduled: false };
        pendingAdEndReload = request;
        if (isPageHidden()) {
            console.log('[VAFT] ad-end player reload deferred: hidden tab');
        }
        tryAdEndReload(request);
    }
    function tryAdEndReload(request, stalledPlayer = null) {
        if (pendingAdEndReload !== request) {
            return;
        }
        if (request.href !== document.location.href) {
            pendingAdEndReload = null;
            return;
        }
        if (request.retryScheduled || (isPageHidden() && !stalledPlayer)) {
            return;
        }
        const playerAndState = stalledPlayer ?? getPlayerAndState();
        if (!playerAndState?.player || !playerAndState.state) {
            if (request.retries === 3) {
                pendingAdEndReload = null;
                console.log('[VAFT] ad-end player reload skipped: player unavailable');
                return;
            }
            request.retries++;
            request.retryScheduled = true;
            setTimeout(() => {
                request.retryScheduled = false;
                tryAdEndReload(request);
            }, 400);
            return;
        }
        pendingAdEndReload = null;
        try {
            if (doTwitchPlayerTask(false, true, playerAndState)) {
                lastAdEndReload = { channelName: request.channelName, href: request.href, at: Date.now() };
                if (stalledPlayer) {
                    console.log('[VAFT] ad-end player reload: reason=hidden-stall');
                }
            }
        } catch {
            console.warn('[VAFT] ad-end player reload failed');
        }
    }
    const playerBufferState = {
        channelName: null,
        hasStreamStarted: false,
        position: 0,
        bufferedPosition: 0,
        bufferDuration: 0,
        numSame: 0,
        lastFixTime: 0,
        sampledAt: 0,
        recovery: null,
        isLive: true
    };
    let isMeasuringAdResume = false;
    function measureAdResume() {
        if (isMeasuringAdResume) {
            return;
        }
        const videos = Array.from(document.querySelectorAll('.video-player video')).filter(video => !video.paused && !video.ended);
        if (videos.length !== 1 || !Number.isFinite(videos[0].currentTime)) {
            console.log('[VAFT] ad return playback unavailable: no unique playing video');
            return;
        }
        const [video] = videos;
        const began = performance.now();
        const initialTime = video.currentTime;
        let furthestTime = initialTime;
        let rewindMs = 0;
        let seeks = 0;
        let waits = 0;
        function sample() {
            const position = video.currentTime;
            if (Number.isFinite(position)) {
                furthestTime = Math.max(furthestTime, position);
                rewindMs = Math.max(rewindMs, Math.round((furthestTime - position) * 1000));
            }
        }
        const onSeeking = () => { seeks++; sample(); };
        const onWaiting = () => { waits++; };
        isMeasuringAdResume = true;
        video.addEventListener('seeking', onSeeking);
        video.addEventListener('waiting', onWaiting);
        function poll() {
            sample();
            const elapsedMs = Math.round(performance.now() - began);
            if (video.isConnected && elapsedMs < 5000) {
                setTimeout(poll, 250);
                return;
            }
            video.removeEventListener('seeking', onSeeking);
            video.removeEventListener('waiting', onWaiting);
            isMeasuringAdResume = false;
            const progressMs = Number.isFinite(video.currentTime) ? Math.round((video.currentTime - initialTime) * 1000) : 'unknown';
            console.log(`[VAFT] ad return playback: rewindMs=${rewindMs} seeks=${seeks} waits=${waits} progressMs=${progressMs} detached=${!video.isConnected} elapsedMs=${elapsedMs}`);
        }
        setTimeout(poll, 250);
    }
    function monitorPlayerBuffering() {
        if (playerForMonitoringBuffering) {
            try {
                const player = playerForMonitoringBuffering.player;
                const state = playerForMonitoringBuffering.state;
                if (!player.core) {
                    playerForMonitoringBuffering = null;
                } else if (state.props?.content?.type === 'live' && !player.isPaused() && !player.getHTMLVideoElement()?.ended && !isActivelyStrippingAds) {
                    const m3u8Url = player.core?.state?.path;
                    if (m3u8Url) {
                      const fileName = new URL(m3u8Url).pathname.split('/').pop();
                      if (fileName?.endsWith('.m3u8')) {
                          const channelName = fileName.slice(0, -5);
                          if (playerBufferState.channelName != channelName) {
                              playerBufferState.channelName = channelName;
                              playerBufferState.hasStreamStarted = false;
                              playerBufferState.numSame = 0;
                               playerBufferState.sampledAt = 0;
                               playerBufferState.recovery = null;
                              //console.log('Channel changed to ' + channelName);
                          }
                      }
                    }
                    if (player.getState() === 'Playing') {
                        playerBufferState.hasStreamStarted = true;
                    }
                    const position = player.core?.state?.position;
                    const bufferedPosition = player.core?.state?.bufferedPosition;
                    const bufferDuration = player.getBufferDuration();
                    if (position !== undefined && bufferedPosition !== undefined) {
                        const now = Date.now();
                        const elapsed = playerBufferState.sampledAt ? (now - playerBufferState.sampledAt) / 1000 : 0;
                        const advance = position - playerBufferState.position;
                        let recovery = playerBufferState.recovery;
                        if (recovery) {
                            // A few small gap jumps are not continuous playback.
                            const advancing = elapsed > 0 && advance >= elapsed * 0.5 && advance <= elapsed * 2;
                            recovery.steadySamples = advancing ? recovery.steadySamples + 1 : 0;
                            if (recovery.steadySamples >= PlayerBufferingSameStateCount) {
                                recovery = playerBufferState.recovery = null;
                            }
                        }
                        const fallbackReload = !PlayerBufferingDoPlayerReload && recovery && bufferDuration >= 2;
                        const gapJump = fallbackReload && elapsed > 0 && advance > 0 && advance <= elapsed * 0.25;
                        const hiddenAdReload = pendingAdEndReload?.channelName === playerBufferState.channelName &&
                            !player.core?.paused && bufferDuration >= 0 && bufferDuration < PlayerBufferingDangerZone && isPageHidden()
                            ? pendingAdEndReload : null;
                        const isStalled = advance === 0 || (!hiddenAdReload && (gapJump || bufferDuration < PlayerBufferingDangerZone));
                        //console.log('position:' + position + ' bufferDuration:' + bufferDuration + ' bufferPosition:' + bufferedPosition + ' state: ' + player.core?.state?.state + ' started: ' + playerBufferState.hasStreamStarted);
                        // NOTE: This could be improved. It currently lets the player fully eat the full buffer before it triggers pause/play
                        if (playerBufferState.hasStreamStarted &&
                            (!PlayerBufferingPrerollCheckEnabled || position > PlayerBufferingPrerollCheckOffset) &&
                            isStalled &&
                            playerBufferState.bufferedPosition == bufferedPosition &&
                            playerBufferState.bufferDuration >= bufferDuration &&
                            (position != 0 || bufferedPosition != 0 || bufferDuration != 0)
                        ) {
                            playerBufferState.numSame++;
                            const retryDelay = fallbackReload ? 4000 : PlayerBufferingMinRepeatDelay;
                            if (hiddenAdReload && playerBufferState.numSame >= PlayerBufferingSameStateCount) {
                                tryAdEndReload(hiddenAdReload, playerForMonitoringBuffering);
                            } else if (playerBufferState.numSame >= PlayerBufferingSameStateCount && now - playerBufferState.lastFixTime >= retryDelay && !recovery?.reloadIssued) {
                                const hidden = fallbackReload && isPageHidden();
                                if (!hidden) {
                                    console.log('Attempt to fix buffering position:' + position + ' bufferedPosition:' + bufferedPosition + ' bufferDuration:' + bufferDuration);
                                    const isReload = Boolean(PlayerBufferingDoPlayerReload || fallbackReload);
                                    if (fallbackReload) {
                                        recovery.reloadIssued = true;
                                        console.log(`[VAFT] buffering recovery: action=reload reason=stall-after-pause-play bufferMs=${Math.round(bufferDuration * 1000)}`);
                                    }
                                    const attempted = doTwitchPlayerTask(!isReload, isReload);
                                    if (fallbackReload && !attempted) {
                                        recovery.reloadIssued = false;
                                    } else if (attempted && !isReload && !recovery) {
                                        playerBufferState.recovery = { reloadIssued: false, steadySamples: 0 };
                                    }
                                    playerBufferState.lastFixTime = now;
                                    playerBufferState.numSame = 0;
                                }
                            }
                        } else {
                            playerBufferState.numSame = 0;
                        }
                        playerBufferState.position = position;
                        playerBufferState.bufferedPosition = bufferedPosition;
                        playerBufferState.bufferDuration = bufferDuration;
                        playerBufferState.sampledAt = now;
                    } else {
                        playerBufferState.numSame = 0;
                    }
                }
            } catch (err) {
                console.error('error when monitoring player for buffering: ' + err);
                playerForMonitoringBuffering = null;
            }
        }
        if (!playerForMonitoringBuffering) {
            const playerAndState = getPlayerAndState();
            if (playerAndState && playerAndState.player && playerAndState.state) {
                playerForMonitoringBuffering = {
                    player: playerAndState.player,
                    state: playerAndState.state
                };
            }
        }
        const isLive = playerForMonitoringBuffering?.state?.props?.content?.type === 'live';
        if (playerBufferState.isLive && !isLive) {
            playerBufferState.recovery = null;
            playerBufferState.sampledAt = 0;
            updateAdblockBanner({
                hasAds: false
            });
        }
        playerBufferState.isLive = isLive;
        setTimeout(monitorPlayerBuffering, PlayerBufferingDelay);
    }
    function updateAdblockBanner(data) {
        const playerRootDiv = document.querySelector('.video-player');
        if (playerRootDiv != null) {
            let adBlockDiv = null;
            adBlockDiv = playerRootDiv.querySelector('.adblock-overlay');
            if (adBlockDiv == null) {
                adBlockDiv = document.createElement('div');
                adBlockDiv.className = 'adblock-overlay';
                adBlockDiv.innerHTML = '<div class="player-adblock-notice" style="color: white; background-color: rgba(0, 0, 0, 0.8); position: absolute; top: 0px; left: 0px; padding: 5px;"><p></p></div>';
                adBlockDiv.style.display = 'none';
                adBlockDiv.P = adBlockDiv.querySelector('p');
                playerRootDiv.appendChild(adBlockDiv);
            }
            if (adBlockDiv != null) {
                isActivelyStrippingAds = data.isStrippingAdSegments;
                adBlockDiv.P.textContent = 'Blocking' + (data.isMidroll ? ' midroll' : '') + ' ads' + (data.isStrippingAdSegments ? ' (stripping)' : '');// + (data.numStrippedAdSegments > 0 ? ` (${data.numStrippedAdSegments})` : '');
                adBlockDiv.style.display = data.hasAds && playerBufferState.isLive ? 'block' : 'none';
            }
        }
    }
    function getPlayerAndState() {
        function findReactNode(root, constraint) {
            if (root.stateNode && constraint(root.stateNode)) {
                return root.stateNode;
            }
            let node = root.child;
            while (node) {
                const result = findReactNode(node, constraint);
                if (result) {
                    return result;
                }
                node = node.sibling;
            }
            return null;
        }
        function findReactRootNode() {
            let reactRootNode = null;
            const rootNode = document.querySelector('#root');
            if (rootNode && rootNode._reactRootContainer && rootNode._reactRootContainer._internalRoot && rootNode._reactRootContainer._internalRoot.current) {
                reactRootNode = rootNode._reactRootContainer._internalRoot.current;
            }
            if (reactRootNode == null && rootNode != null) {
                const containerName = Object.keys(rootNode).find(x => x.startsWith('__reactContainer'));
                if (containerName != null) {
                    reactRootNode = rootNode[containerName];
                }
            }
            return reactRootNode;
        }
        const reactRootNode = findReactRootNode();
        if (!reactRootNode) {
            return null;
        }
        let player = findReactNode(reactRootNode, node => node.setPlayerActive && node.props && node.props.mediaPlayerInstance);
        player = player && player.props && player.props.mediaPlayerInstance ? player.props.mediaPlayerInstance : null;
        if (player?.playerInstance) {
            player = player.playerInstance;
        }
        const playerState = findReactNode(reactRootNode, node => node.setSrc && node.setInitialPlaybackSettings);
        return  {
            player: player,
            state: playerState
        };
    }
    function doTwitchPlayerTask(isPausePlay, isReload, playerAndState = getPlayerAndState()) {
        if (!playerAndState) {
            console.log('Could not find react root');
            return;
        }
        const player = playerAndState.player;
        const playerState = playerAndState.state;
        if (!player) {
            console.log('Could not find player');
            return;
        }
        if (!playerState) {
            console.log('Could not find player state');
            return;
        }
        if (player.isPaused() || player.core?.paused) {
            return;
        }
        playerBufferState.lastFixTime = Date.now();
        playerBufferState.numSame = 0;
        if (isPausePlay) {
            player.pause();
            player.play();
            return true;
        }
        if (isReload) {
            const lsKeyQuality = 'video-quality';
            const lsKeyMuted = 'video-muted';
            const lsKeyVolume = 'volume';
            let currentQualityLS = null;
            let currentMutedLS = null;
            let currentVolumeLS = null;
            try {
                currentQualityLS = localStorage.getItem(lsKeyQuality);
                currentMutedLS = localStorage.getItem(lsKeyMuted);
                currentVolumeLS = localStorage.getItem(lsKeyVolume);
                if (localStorageHookFailed && player?.core?.state) {
                    localStorage.setItem(lsKeyMuted, JSON.stringify({default:player.core.state.muted}));
                    localStorage.setItem(lsKeyVolume, player.core.state.volume);
                }
                if (localStorageHookFailed && player?.core?.state?.quality?.group) {
                    localStorage.setItem(lsKeyQuality, JSON.stringify({default:player.core.state.quality.group}));
                }
            } catch {}
            console.log('Reloading Twitch player');
            playerState.setSrc({ isNewMediaPlayerInstance: true, refreshAccessToken: true });
            postTwitchWorkerMessage('TriggeredPlayerReload');
            player.play();
            if (localStorageHookFailed && (currentQualityLS || currentMutedLS || currentVolumeLS)) {
                setTimeout(() => {
                    try {
                        if (currentQualityLS) {
                            localStorage.setItem(lsKeyQuality, currentQualityLS);
                        }
                        if (currentMutedLS) {
                            localStorage.setItem(lsKeyMuted, currentMutedLS);
                        }
                        if (currentVolumeLS) {
                            localStorage.setItem(lsKeyVolume, currentVolumeLS);
                        }
                    } catch {}
                }, 3000);
            }
            return true;
        }
    }
    window.reloadTwitchPlayer = () => {
        doTwitchPlayerTask(false, true);
    };
    function postTwitchWorkerMessage(key, value) {
        twitchWorkers.forEach((worker) => {
            worker.postMessage({key: key, value: value});
        });
    }
    async function handleWorkerFetchRequest(fetchRequest, signal) {
        try {
            const response = await window.realFetch(fetchRequest.url, { ...fetchRequest.options, signal });
            const responseBody = await response.text();
            const responseObject = {
                id: fetchRequest.id,
                status: response.status,
                statusText: response.statusText,
                headers: Object.fromEntries(response.headers.entries()),
                body: responseBody
            };
            return responseObject;
        } catch (error) {
            return {
                id: fetchRequest.id,
                error: error.message
            };
        }
    }
    function hookFetch() {
        const realFetch = window.fetch;
        window.realFetch = realFetch;
        window.fetch = function(url, init, ...args) {
            if (typeof url === 'string') {
                if (url.includes('gql')) {
                    let deviceId = init.headers['X-Device-Id'];
                    if (typeof deviceId !== 'string') {
                        deviceId = init.headers['Device-ID'];
                    }
                    if (typeof deviceId === 'string' && GQLDeviceID != deviceId) {
                        GQLDeviceID = deviceId;
                        postTwitchWorkerMessage('UpdateDeviceId', GQLDeviceID);
                    }
                    if (typeof init.headers['Client-Version'] === 'string' && init.headers['Client-Version'] !== ClientVersion) {
                        postTwitchWorkerMessage('UpdateClientVersion', ClientVersion = init.headers['Client-Version']);
                    }
                    if (typeof init.headers['Client-Session-Id'] === 'string' && init.headers['Client-Session-Id'] !== ClientSession) {
                        postTwitchWorkerMessage('UpdateClientSession', ClientSession = init.headers['Client-Session-Id']);
                    }
                    if (typeof init.headers['Client-Integrity'] === 'string' && init.headers['Client-Integrity'] !== ClientIntegrityHeader) {
                        postTwitchWorkerMessage('UpdateClientIntegrityHeader', ClientIntegrityHeader = init.headers['Client-Integrity']);
                    }
                    if (typeof init.headers['Authorization'] === 'string' && init.headers['Authorization'] !== AuthorizationHeader) {
                        postTwitchWorkerMessage('UpdateAuthorizationHeader', AuthorizationHeader = init.headers['Authorization']);
                    }
                    // Get rid of mini player above chat - TODO: Reject this locally instead of having server reject it
                    if (init && typeof init.body === 'string' && init.body.includes('PlaybackAccessToken') && init.body.includes('picture-by-picture')) {
                        init.body = '';
                    }
                    if (ForceAccessTokenPlayerType && typeof init.body === 'string' && init.body.includes('PlaybackAccessToken')) {
                        let replacedPlayerType = '';
                        const newBody = JSON.parse(init.body);
                        if (Array.isArray(newBody)) {
                            for (let i = 0; i < newBody.length; i++) {
                                if (newBody[i]?.variables?.playerType && newBody[i]?.variables?.playerType !== ForceAccessTokenPlayerType) {
                                    replacedPlayerType = newBody[i].variables.playerType;
                                    newBody[i].variables.playerType = ForceAccessTokenPlayerType;
                                }
                            }
                        } else {
                            if (newBody?.variables?.playerType && newBody?.variables?.playerType !== ForceAccessTokenPlayerType) {
                                replacedPlayerType = newBody.variables.playerType;
                                newBody.variables.playerType = ForceAccessTokenPlayerType;
                            }
                        }
                        if (replacedPlayerType) {
                            console.log(`Replaced '${replacedPlayerType}' player type with '${ForceAccessTokenPlayerType}' player type`);
                            init.body = JSON.stringify(newBody);
                        }
                    }
                }
            }
            return realFetch.apply(this, arguments);
        };
    }
    function onContentLoaded() {
        // This stops Twitch from pausing the player when in another tab and an ad shows.
        // Taken from https://github.com/saucettv/VideoAdBlockForTwitch/blob/cefce9d2b565769c77e3666ac8234c3acfe20d83/chrome/content.js#L30
        try {
            Object.defineProperty(document, 'visibilityState', {
                get() {
                    return 'visible';
                }
            });
        }catch{}
        let webkitHidden = document.__lookupGetter__('webkitHidden');
        try {
            Object.defineProperty(document, 'hidden', {
                get() {
                    return false;
                }
            });
        }catch{}
        const block = e => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        };
        let wasVideoPlaying = true;
        const visibilityChange = e => {
            const hidden = isPageHidden() || (webkitHidden && webkitHidden.apply(document) === true);
            if (!hidden && pendingAdEndReload) {
                tryAdEndReload(pendingAdEndReload);
            }
            const isChrome = typeof chrome !== 'undefined';
            const videos = document.getElementsByTagName('video');
            if (videos.length > 0) {
                if (hidden) {
                    wasVideoPlaying = !videos[0].paused && !videos[0].ended;
                } else {
                    if (!playerBufferState.hasStreamStarted) {
                        //console.log('Tab focused. Stream should be active');
                        playerBufferState.hasStreamStarted = true;
                    }
                    if (isChrome && wasVideoPlaying && !videos[0].ended && videos[0].paused && videos[0].muted) {
                        videos[0].play();
                    }
                }
            }
            block(e);
        };
        document.addEventListener('visibilitychange', visibilityChange, true);
        document.addEventListener('webkitvisibilitychange', visibilityChange, true);
        document.addEventListener('mozvisibilitychange', visibilityChange, true);
        document.addEventListener('hasFocus', block, true);
        try {
            if (/Firefox/.test(navigator.userAgent)) {
                Object.defineProperty(document, 'mozHidden', {
                    get() {
                        return false;
                    }
                });
            } else {
                Object.defineProperty(document, 'webkitHidden', {
                    get() {
                        return false;
                    }
                });
            }
        }catch{}
        // Hooks for preserving volume / resolution
        try {
            const keysToCache = [
                'video-quality',
                'video-muted',
                'volume',
                'lowLatencyModeEnabled',// Low Latency
                'persistenceEnabled',// Mini Player
            ];
            const cachedValues = new Map();
            for (let i = 0; i < keysToCache.length; i++) {
                cachedValues.set(keysToCache[i], localStorage.getItem(keysToCache[i]));
            }
            const realSetItem = localStorage.setItem;
            localStorage.setItem = function(key, value) {
                if (cachedValues.has(key)) {
                    cachedValues.set(key, value);
                }
                realSetItem.apply(this, arguments);
            };
            const realGetItem = localStorage.getItem;
            localStorage.getItem = function(key) {
                if (cachedValues.has(key)) {
                    return cachedValues.get(key);
                }
                return realGetItem.apply(this, arguments);
            };
            if (!localStorage.getItem.toString().includes(Object.keys({cachedValues})[0])) {
                // These hooks are useful to preserve player state on player reload
                // Firefox doesn't allow hooking of localStorage functions but chrome does
                localStorageHookFailed = true;
            }
        } catch (err) {
            console.log('localStorageHooks failed ' + err)
            localStorageHookFailed = true;
        }
    }
    declareOptions(window);
    hookWindowWorker();
    hookFetch();
    console.log(`[VAFT] page hooks installed build=${vaftBuild}`);
    if (PlayerBufferingFix) {
        monitorPlayerBuffering();
    }
    if (document.readyState === "complete" || document.readyState === "loaded" || document.readyState === "interactive") {
        onContentLoaded();
    } else {
        window.addEventListener("DOMContentLoaded", function() {
            onContentLoaded();
        });
    }
    window.simulateAds = (depth) => {
        if (depth === undefined || depth < 0) {
            console.log('Ad depth paramter required (0 = no simulated ad, 1+ = use backup player for given depth)');
            return;
        }
        postTwitchWorkerMessage('SimulateAds', depth);
    };
    window.allSegmentsAreAdSegments = () => {
        postTwitchWorkerMessage('AllSegmentsAreAdSegments');
    };
})();
