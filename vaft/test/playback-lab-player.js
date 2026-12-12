(function () {
    const video = document.querySelector('video');
    const durations = { waiting: 0, stalled: 0 };
    for (const name of Object.keys(durations)) {
        video.addEventListener(name, () => { durations[name]++; });
    }
    let active;
    let afterAd;
    let reloads = 0;
    let frames = 0;
    let firstLiveFrameAt = null;
    let lastLiveFrameTime = null;
    let frameRepeats = 0;
    let mediaDuration;
    let renderingLiveSource = false;
    if ('requestVideoFrameCallback' in video) {
        const onFrame = (_, metadata) => {
            frames++;
            if (renderingLiveSource) {
                if (firstLiveFrameAt === null) firstLiveFrameAt = performance.now();
                if (lastLiveFrameTime !== null && metadata.mediaTime < lastLiveFrameTime - 0.1) frameRepeats++;
                lastLiveFrameTime = metadata.mediaTime;
            }
            video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
    }

    function event(target, name, errorTarget = target) {
        return new Promise((resolve, reject) => {
            const clear = () => {
                target.removeEventListener(name, ready);
                errorTarget.removeEventListener('error', failed);
            };
            const ready = () => { clear(); resolve(); };
            const failed = () => {
                clear();
                reject(new Error(`${name} failed: ${errorTarget.error?.message || 'media error'}`));
            };
            target.addEventListener(name, ready);
            errorTarget.addEventListener('error', failed);
        });
    }

    async function append(buffer, url) {
        const data = await window.askVaft({ url: new URL(url, location.href).href, binary: true });
        const updated = event(buffer, 'updateend');
        buffer.appendBuffer(data);
        await updated;
    }

    async function appendTrack(buffer, base, slots) {
        for (const slot of slots) await append(buffer, `${base}/${slot}.m4s`);
    }

    async function addSegments(session, videoBase, videoSlots, audioSlots) {
        await Promise.all([
            appendTrack(session.picture, videoBase, videoSlots),
            appendTrack(session.sound, '/lab/audio', audioSlots)
        ]);
    }

    async function startSource(videoBase, codec, slots, startAt, isLive) {
        const media = new MediaSource();
        const opened = event(media, 'sourceopen', video);
        const previousUrl = active?.url;
        const url = URL.createObjectURL(media);
        renderingLiveSource = false;
        video.src = url;
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        await opened;
        const picture = media.addSourceBuffer(codec);
        const sound = media.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
        active = { url, picture, sound, codec, videoBase };
        media.duration = mediaDuration;
        await Promise.all([append(picture, `${videoBase}/init.mp4`), append(sound, '/lab/audio/init.mp4')]);
        const startup = isLive ? slots.slice(0, 2) : slots;
        await addSegments(active, videoBase, startup, startup);
        const seeked = event(video, 'seeked');
        video.currentTime = startAt;
        await seeked;
        renderingLiveSource = isLive;
        await video.play();
        const tail = slots.slice(startup.length);
        // Deliver the first 10s in a burst, then one new segment per second.
        const session = active;
        active.tail = (async () => {
            const began = performance.now();
            for (const slot of tail) {
                if (slot >= 19) await new Promise(resolve => setTimeout(resolve, began + 3850 + (slot - 19) * 1000 - performance.now()));
                await addSegments(session, videoBase, [slot], [slot]);
            }
        })();
        active.tail.catch(() => {});
    }

    function ranges(buffer) {
        return Array.from({ length: buffer.length }, (_, i) => [buffer.start(i), buffer.end(i)]);
    }

    function reachTime(position) {
        return new Promise(resolve => {
            const check = () => {
                if (video.currentTime >= position) {
                    video.removeEventListener('timeupdate', check);
                    resolve();
                }
            };
            video.addEventListener('timeupdate', check);
            check();
        });
    }

    let endPlan;
    let notifyReload;
    const pendingReload = new Promise(resolve => { notifyReload = resolve; });
    const player = {
        core: null,
        isPaused: () => Boolean(player.core && video.paused),
        getState: () => video.paused ? 'Paused' : 'Playing',
        getBufferDuration: () => Math.max(0, player.core.state.bufferedPosition - video.currentTime),
        pause() {},
        play() {},
        getHTMLVideoElement: () => video
    };
    document.querySelector('#root').__reactContainerFixture = {
        stateNode: {
            props: { mediaPlayerInstance: player, content: { type: 'live' } },
            setPlayerActive() {},
            setInitialPlaybackSettings() {},
            setSrc() {
                reloads++;
                afterAd = startSource(endPlan.videoBase, endPlan.codec, endPlan.audioSlots, endPlan.audioSlots[0] + 0.1, true);
                afterAd.catch(() => {});
                notifyReload();
            }
        }
    };

    window.playbackLab = {
        position: () => ({ time: video.currentTime, reloads }),
        supports: codec => 'requestVideoFrameCallback' in video && typeof MediaSource !== 'undefined' &&
            MediaSource.isTypeSupported(codec) && MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'),
        prepare(videoBase, codec, duration) {
            mediaDuration = duration;
            return startSource(videoBase, codec, [0, 1, 2], 1, false);
        },
        async enter(playlist) {
            const clips = [...playlist.matchAll(/\/lab\/video\/(\d+)\/(\d+)\.m4s/g)];
            if (!clips.length) throw new Error('Backup playlist empty');
            const videoBase = `/lab/video/${clips[0][1]}`;
            if (videoBase !== active.videoBase) await append(active.picture, `${videoBase}/init.mp4`);
            const slots = clips.map(clip => Number(clip[2]));
            await addSegments(active, videoBase, slots, slots);
            const nearBoundary = event(video, 'seeked');
            video.currentTime = 2.65;
            await nearBoundary;
            const began = performance.now();
            await reachTime(3.2);
            const entry = { height: video.videoHeight, position: video.currentTime, boundaryMs: Math.round(performance.now() - began) };
            const seeked = event(video, 'seeked');
            video.currentTime = 4.7;
            await seeked;
            return entry;
        },
        beforeEnd(videoBase, codec, liveSlots, mode) {
            endPlan = { videoBase, codec, videoSlots: liveSlots.slice(1), audioSlots: liveSlots.slice(mode === 'native' ? 1 : 4) };
            if (mode === 'background') {
                player.core = { state: {
                    path: `${location.origin}/api/channel/hls/fixture.m3u8`,
                    get position() { return video.currentTime; },
                    get bufferedPosition() {
                        return video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
                    }
                } };
                window.playbackLabHidden = true;
            }
            return performance.now();
        },
        async finish(mode) {
            const keepsSource = mode === 'direct' || mode === 'native';
            if (!keepsSource) {
                if (mode === 'background') {
                    await pendingReload;
                }
                if (!afterAd) throw new Error('No reload from playback worker');
                await afterAd;
            }
            const start = video.currentTime;
            const startFrames = frames;
            const startQuality = video.getVideoPlaybackQuality?.();
            const before = { ...durations };
            const directAppend = keepsSource && addSegments(active, endPlan.videoBase, endPlan.videoSlots, endPlan.audioSlots);
            const began = performance.now();
            await Promise.all([directAppend, new Promise(resolve => setTimeout(resolve, mode === 'direct' ? 3100 : 7000))]);
            const watchMs = Math.round(performance.now() - began);
            const end = video.currentTime;
            const presented = frames - startFrames;
            const endQuality = video.getVideoPlaybackQuality?.();
            const decoded = endQuality && startQuality ? endQuality.totalVideoFrames - startQuality.totalVideoFrames : null;
            const dropped = endQuality && startQuality ? endQuality.droppedVideoFrames - startQuality.droppedVideoFrames : null;
            await active.tail;
            return {
                reloads,
                start,
                end,
                advancedSeconds: Number((end - start).toFixed(3)),
                frames: presented,
                decodedFrames: decoded,
                droppedFrames: dropped,
                frameRepeats,
                watchMs,
                height: video.videoHeight,
                firstLiveFrameAt,
                waits: durations.waiting - before.waiting,
                stalls: durations.stalled - before.stalled,
                audio: ranges(active.sound.buffered),
                video: ranges(active.picture.buffered)
            };
        }
    };
})();
