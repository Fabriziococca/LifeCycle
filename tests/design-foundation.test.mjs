import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { browserAssetNames } from '../browser-assets.mjs';

const css = await readFile(new URL('../design-tokens.css', import.meta.url), 'utf8');
function palette(block) { return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[a-f0-9]{6});/gi)].map(m => [m[1], m[2]])); }
function luminance(hex) {
    const rgb = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255)
        .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
    return rgb.reduce((sum,v,i) => sum+v*[.2126,.7152,.0722][i],0);
}
for (const [name,block] of [
    ['dark',css.match(/:root\s*\{([\s\S]*?)\n\}/)[1]],
    ['light',css.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/)[1]]
]) test(`${name}: text, secondary text and action labels stay readable`, () => {
    const values=palette(block);
    for(const [fg,bg] of [['text-primary','bg-color'],['text-secondary','surface-solid'],['text-on-accent','primary-color']]) {
        const a=luminance(values[fg]),b=luminance(values[bg]);
        assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,`${name}: ${fg}/${bg}`);
    }
});

test('self-hosted design assets are included in browser, recovery and native web builds',async()=>{
    const [index,recovery,worker,bundler]=await Promise.all(['index.html','recovery.html','sw.js','scripts/build-capacitor-web.mjs'].map(file=>readFile(new URL('../'+file,import.meta.url),'utf8')));
    const assets = browserAssetNames(index);
    assert.match(assets.stylesheet,/^app\.styles\.[a-f0-9]{16}\.css$/);
    assert.match(recovery,/design-tokens\.css/);
    assert.match(recovery,/font-src 'self'/);
    assert.match(worker,/'\/design-tokens\.css'/);
    for(const file of ['design-tokens.css','visual.css','work.css'])assert.ok(bundler.includes(`'${file}'`));
    await access(new URL('../assets/fonts/inter-latin.woff2',import.meta.url));
    await access(new URL('../assets/fonts/Inter-OFL.txt',import.meta.url));
    assert.doesNotMatch(index,/unpkg\.com/);
    const publishedStyles=await readFile(new URL('../'+assets.stylesheet,import.meta.url),'utf8');
    assert.ok(publishedStyles.indexOf('Source: design-tokens.css')<publishedStyles.indexOf('Source: style.css'));
    assert.match(publishedStyles,/vendor\/phosphor\/regular\/Phosphor\.woff2/);
    const icons=await readFile(new URL('../vendor/phosphor/phosphor.css',import.meta.url),'utf8');
    for(const font of icons.matchAll(/url\('\.\/(.*?)'\)/g))await access(new URL('../vendor/phosphor/'+font[1],import.meta.url));
});

test('bundling preserves every Phosphor glyph and both duotone layers',async()=>{
    const index=await readFile(new URL('../index.html',import.meta.url),'utf8');
    const {stylesheet}=browserAssetNames(index);
    const source=await readFile(new URL('../vendor/phosphor/phosphor.css',import.meta.url),'utf8');
    const published=await readFile(new URL('../'+stylesheet,import.meta.url),'utf8');
    function glyphs(css) {
        const result=new Map();
        const rules=/(\.ph(?:-[a-z]+)?|:is\(\.ph[^)]+\))(\.ph-[\w-]+:(?:before|after))\s*\{\s*content:\s*"([^"]+)"/g;
        for(const [,selector,icon,value] of css.matchAll(rules)) {
            const faces=selector.startsWith(':is(')?selector.slice(4,-1).split(','):[selector];
            const glyph=value.startsWith('\\')?String.fromCodePoint(parseInt(value.slice(1),16)):value;
            for(const face of faces) result.set(face+icon,glyph);
        }
        return result;
    }
    const expected=glyphs(source);
    assert.ok(expected.size>10000);
    assert.deepEqual(glyphs(published),expected);
});
