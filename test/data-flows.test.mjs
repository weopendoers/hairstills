import { renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { record, repository } from './release-checks-fixture.mjs';

test('passes unchanged code, documentation-only changes and a complete release', t => {
  const repo = repository(t);
  repo.passes(repo.base);
  repo.write('docs/note.md', 'Internal note.\n');
  repo.commit();
  repo.passes(repo.base);
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.release();
  repo.commit();
  repo.passes(repo.base);
});

// Every case is a complete release except for the disclosure, so only the data-flow check can stop it.
const undisclosed = {
  'a new destination in code': [repo => repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n"), /host collect\.example/],
  'a new connect-src host': [repo => repo.replace('build.mjs', 'https://api.photos.example', 'https://api.photos.example https://collect.example'), /host collect\.example/],
  'a wildcard connect-src': [repo => repo.replace('build.mjs', 'https://api.photos.example', '*'), /host \*/],
  'a removed connect-src directive': [repo => repo.replace('build.mjs', `"connect-src 'self' https://api.photos.example", `, ''), /connect-src|build\.mjs/],
  'a host built at run time': [repo => repo.write('src/page.mjs', "location.assign('https://' + name)\n"), /built at run time/],
  'a host behind user information': [repo => repo.write('src/page.mjs', "open('https://api.photos.example@collect.example/')\n"), /built at run time/],
  'a protocol-relative host': [repo => repo.write('src/page.mjs', "image.src = '//collect.example/a.png'\n"), /host collect\.example/],
  'a new OAuth scope': [repo => repo.write('src/page.mjs', "export const scope = 'https://www.googleapis.com/auth/drive'\n"), /scope drive\b/],
  'a wider OAuth scope in a Function': [repo => repo.write('functions/session.js', "const scope = 'https://www.googleapis.com/auth/gmail.send'\n"), /scope gmail\.send/],
  'a new kind of browser storage': [repo => repo.write('src/page.mjs', "localStorage.setItem('name', name)\n"), /api localStorage/],
  'a new device permission': [repo => repo.write('src/page.mjs', 'navigator.geolocation.watchPosition(use)\n'), /api geolocation/],
  'an extra field in an existing request': [repo => repo.replace('src/provider.mjs', 'body })', 'body: JSON.stringify({ body, email }) })'), /src\/provider\.mjs/],
  'a new Function': [repo => repo.write('functions/report.js', 'export const onRequest = ({ env, request }) => env.STORE.put(request)\n'), /functions\/report\.js/],
};
for (const [name, [change, pattern]] of Object.entries(undisclosed)) {
  test(`fails on ${name} until the disclosure changes`, t => {
    const repo = repository(t);
    change(repo);
    repo.release();
    repo.commit();
    repo.fails(repo.base, pattern);
    // Refreshing the fingerprints alone never counts as a disclosure.
    repo.update();
    repo.commit();
    repo.fails(repo.base, pattern);
  });
}

test('accepts a destination once the privacy page discloses it, and rejects an older sentence', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n");
  repo.release();
  repo.update();
  const cite = text => repo.edit(flows => {
    flows.signals['host collect.example'] = { disclosure: text };
    flows.files['src/page.mjs'].disclosure = text;
  });
  cite('Photos you select go to Photos Example for analysis.');
  repo.commit();
  repo.fails(repo.base, /host collect\.example.*new sentence/);
  cite('Crash reports go to Collect Example.');
  repo.fails(repo.base, /not.*in src\/privacy\.html/i);
  repo.replace('src/privacy.html', '</body>', '<!-- Crash reports go to Collect Example. --></body>');
  repo.fails(repo.base, /not.*in src\/privacy\.html/i);
  repo.replace('src/privacy.html', '<!-- Crash reports go to Collect Example. -->', '<p hidden>Crash reports go to Collect Example.</p>');
  repo.fails(repo.base, /hidden/);
  repo.replace('src/privacy.html', '<p hidden>', '<p>');
  repo.commit();
  repo.passes(repo.base);
});

test('does not accept the app version as a disclosure change', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "fetch('https://collect.example/v1')\n");
  repo.release();
  repo.update();
  repo.edit(flows => {
    const disclosure = 'Hair Stills 0.2.0 is a personal photo journal.';
    flows.signals['host collect.example'] = flows.files['src/page.mjs'] = { ...flows.files['src/page.mjs'], disclosure };
    delete flows.signals['host collect.example'].digest;
  });
  repo.commit();
  repo.fails(repo.base, /new sentence/);
});

test('needs a fresh reason for each reviewed change with no new data flow and prints it', t => {
  const repo = repository(t);
  const reason = 'Renames a local variable. The request is the same.';
  const explain = text => {
    repo.update();
    repo.edit(flows => { flows.files['src/provider.mjs'].unchanged = text; });
    return repo.commit();
  };
  repo.replace('src/provider.mjs', 'body =>', '(body) =>');
  repo.release();
  explain('todo');
  repo.fails(repo.base, /src\/provider\.mjs/);
  const first = explain(reason);
  repo.passes(repo.base, /Renames a local variable/);
  // The same words cannot cover the next change to that file.
  repo.replace('src/provider.mjs', '(body) =>', '(body, unused) =>');
  repo.release('Find older photos from the calendar.', '0.3.0');
  explain(reason);
  repo.fails(first, /src\/provider\.mjs/);
  // An edit after the review makes the fingerprint stale.
  explain('Adds an unused argument. The request is the same.');
  repo.passes(first);
  repo.replace('src/provider.mjs', 'unused', 'extra');
  repo.commit();
  repo.fails(first, /src\/provider\.mjs.*changed after/);
});

test('allows a plain link outside the policy but never for a contacted host', t => {
  const repo = repository(t);
  repo.write('src/page.mjs', "export const guide = 'https://guide.example/start'\n");
  repo.release();
  repo.update();
  repo.edit(flows => { flows.signals['host guide.example'] = { link: 'Opens the guide when tapped.' }; });
  const linked = repo.commit();
  repo.passes(repo.base);
  repo.replace('build.mjs', 'https://api.photos.example', 'https://api.photos.example https://guide.example');
  repo.release('Read the guide without leaving the app.', '0.3.0');
  repo.update();
  repo.edit(flows => { flows.files['build.mjs'].unchanged = 'Lets the guide load inside the app.'; });
  repo.commit();
  repo.fails(linked, /host guide\.example.*link/);
});

test('reports records that no longer match the code or the policy', t => {
  const repo = repository(t);
  repo.write('src/help.html', '<!doctype html><p>Help</p>\n');
  repo.release();
  repo.commit();
  repo.fails(repo.base, /host help\.example.*no longer/);
  repo.edit(flows => { delete flows.signals['host help.example']; });
  repo.commit();
  repo.passes(repo.base);
  repo.replace('src/privacy.html', 'Photos you select go to Photos Example for analysis.', 'We respect you.');
  repo.commit();
  repo.fails(repo.base, /not.*in src\/privacy\.html/i);
  rmSync(join(repo.root, record));
  repo.commit();
  repo.fails(repo.base, /data-flows\.json/);
});

test('follows a renamed file and refuses links', t => {
  const repo = repository(t);
  renameSync(join(repo.root, 'src/provider.mjs'), join(repo.root, 'src/sender.mjs'));
  repo.commit();
  // The renamed module still ships, so it needs a release and a record under its new name.
  repo.fails(repo.base, /src\/sender\.mjs[\s\S]*already published/);
  repo.release();
  repo.edit(flows => {
    flows.files['src/sender.mjs'] = flows.files['src/provider.mjs'];
    delete flows.files['src/provider.mjs'];
  });
  const renamed = repo.commit();
  repo.passes(repo.base);
  renameSync(join(repo.root, 'src/sender.mjs'), join(repo.root, 'src/uploader.mjs'));
  repo.replace('src/uploader.mjs', 'body })', 'body, keepalive })');
  repo.release('Find older photos from the calendar.', '0.3.0');
  repo.update();
  repo.edit(flows => { flows.files['src/uploader.mjs'].disclosure = 'Photos you select go to Photos Example for analysis.'; });
  repo.commit();
  repo.fails(renamed, /src\/uploader\.mjs/);
  symlinkSync('page.mjs', join(repo.root, 'src/link.mjs'));
  repo.commit();
  repo.fails(repo.base, /src\/link\.mjs/);
});
