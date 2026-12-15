// Check the files that ship to users. The legacy four-part number is accepted
// only as the starting point for the independent three-part release series.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { read } = require('../../tests/extract');

const legacy = '68.5.136.2';
const channel = 'https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft.user.js';

function metadata(script, key) {
    const header = script.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)^\/\/ ==\/UserScript==/m);
    assert.ok(header, 'Missing userscript header');
    const matches = [...header[1].matchAll(new RegExp('^// @' + key + '[ \\t]+(.+)$', 'gm'))];
    assert.equal(matches.length, 1, 'Expected one @' + key);
    return matches[0][1].trim();
}

function checkBuild(user, ubo) {
    const version = metadata(user, 'version');
    assert.equal(metadata(user, 'name'), 'TwitchAdSolutions (VAFT FkManu preview)');
    assert.equal(metadata(user, 'namespace'), 'https://github.com/FkManu/TwitchAdSolutions');
    for (const key of ['updateURL', 'downloadURL']) assert.equal(metadata(user, key), channel, key);
    for (const script of [user, ubo]) {
        assert.equal(script.match(/\[FkManu ([\d.]+)\]/)?.[1], version, 'Console version mismatch');
    }
    if (version !== legacy) parseVersion(version);
    return version;
}

function parseVersion(version) {
    assert.match(version, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/, 'Expected X.Y.Z');
    const parts = version.split('.').map(Number);
    assert.ok(parts.every(Number.isSafeInteger) && parts[0] >= 69, 'Independent releases start at 69.0.0');
    return parts;
}

function checkUpgrade(previous, next) {
    const after = parseVersion(next);
    if (previous === legacy) {
        assert.equal(next, '69.0.0', 'First independent release');
        return;
    }
    const before = parseVersion(previous);
    const i = before.findIndex((part, index) => part !== after[index]);
    assert.ok(i >= 0 && after[i] > before[i], 'Version must increase');
}

if (require.main === module) {
    const tag = process.argv[2] || execFileSync('git', [
        'describe', '--tags', '--abbrev=0', '--match', 'v*.*.*'
    ], { encoding: 'utf8' }).trim();
    assert.match(tag, /^v\d+\.\d+\.\d+(?:\.\d+)?$/);
    const prior = execFileSync('git', ['show', tag + ':vaft/vaft.user.js'], { encoding: 'utf8' });
    const previous = metadata(prior, 'version');
    assert.equal(tag, 'v' + previous, 'Previous tag and @version disagree');
    const next = checkBuild(read('vaft/vaft.user.js'), read('vaft/vaft-ublock-origin.js'));
    checkUpgrade(previous, next);
    console.log('Upgrade checked: ' + tag + ' -> v' + next);
}

module.exports = { checkBuild, checkUpgrade };
