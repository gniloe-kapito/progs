"""Daily Windows installer updates and catalog link check. Python 3, standard library."""
import concurrent.futures as cf
import html, json, os, re
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError

page = Path('index.html')
source = page.read_text(encoding='utf8')
catalog = original = source.split('const APPS_DATA =',1)[1].split('/* ── SVG',1)[0]
addresses = dict(re.findall(r'name:\s*"([^"]+)"[^{}]*?link:\s*"(https://[^"]+)"', catalog))
v = r'\d+(?:\.\d+){1,4}'
repos = {
    'TwitchLink': ('devhotteok/TwitchLink',rf'TwitchLinkSetup-{v}\.exe'),
    'Rufus': ('pbatard/rufus',rf'rufus-{v}p\.exe'),
    'Prism Launcher': ('PrismLauncher/PrismLauncher',rf'PrismLauncher-Windows-MSVC-Setup-{v}\.exe'),
    'Czkawka': ('qarmin/czkawka',r'windows_krokiet_on_windows_skia_opengl\.exe'),
    'balenaEtcher': ('balena-io/etcher',rf'(?:balena)?Etcher-{v}\.Setup\.exe'),
}
sites = {
    'Cristalix': ('https://cristalix.gg/launcher',r'https://cristalix\.gg/content/launcher/new/CristalixLauncher-win10\.exe'),
    'HandBrake': ('https://handbrake.fr/downloads.php',rf'https://handbrake\.fr/rotation\.php\?file=HandBrake-{v}-x86_64-Win_GUI\.exe'),
    'VLC': ('https://www.videolan.org/vlc/download-windows.html',rf'https://get\.videolan\.org/vlc/({v})/win64/vlc-\1-win64\.exe'),
    '7-Zip': ('https://7-zip.org/',rf'https://github\.com/ip7z/7zip/releases/download/{v}/7z\d+-x64\.exe'),
    'VirtualBox': ('https://www.virtualbox.org/wiki/Downloads',rf'https://download\.virtualbox\.org/virtualbox/({v})/VirtualBox-\1-\d+-Win\.exe'),
    'CPU-Z': ('https://www.cpuid.com/softwares/cpu-z.html',rf'https://www\.cpuid\.com/downloads/cpu-z/cpu-z_{v}-en\.exe'),
    'Radmin VPN': ('https://www.radmin-vpn.com/',rf'https://download\.radmin-vpn\.com/download/files/Radmin_VPN_{v}\.exe'),
}
def request(url,method='GET'):
    return urlopen(Request(url,method=method,headers={'User-Agent':'Mozilla/5.0 AppHub-LinkCheck/1.0'}),timeout=10)

def read(url):
    with request(url) as r:
        if urlsplit(r.url).hostname!=urlsplit(url).hostname or not r.url.startswith('https://'):
            raise ValueError('unexpected source')
        return r.read(6000000).decode(errors='replace')

def select(name):
    if name in repos:
        repo, pattern = repos[name]
        data = json.loads(read('https://api.github.com/repos/'+repo+'/releases/latest'))
        if data['draft'] or data['prerelease'] or not re.fullmatch('v?'+v,data['tag_name']):
            raise ValueError('unexpected release')
        base = 'https://github.com/'+repo+'/releases/download/'+data['tag_name']+'/'
        return {base+a['name'] for a in data['assets'] if re.fullmatch(pattern,a['name']) and a['browser_download_url']==base+a['name']}
    if name=='Node.js v25':
        data = json.loads(read('https://nodejs.org/dist/index.json'))
        tag=next(d['version'] for d in data if re.fullmatch(r'v25\.\d+\.\d+',d['version']) and 'win-x64-zip' in d['files'])
        return {f'https://nodejs.org/dist/{tag}/node-{tag}-win-x64.zip'}
    url,pattern=sites[name]
    links={urljoin(url,html.unescape(h)) for h in re.findall(r'href=["\x27]([^"\x27]+)',read(url),re.I)}
    return {h.replace('www.cpuid.com/downloads/','download.cpuid.com/') for h in links if re.fullmatch(pattern,h)}

def update(name):
    try:
        old=addresses[name]
        options=select(name)
        if name=='CPU-Z' and options:
            latest=max(tuple(map(int,re.search(v,h)[0].split('.'))) for h in options)
            options={h for h in options if tuple(map(int,re.search(v,h)[0].split('.')))==latest}
        if len(options)!=1: return name,None,'ambiguous or missing'
        new=options.pop()
        if old==new and name!='Cristalix': return name,None,''
        if urlsplit(old).hostname!=urlsplit(new).hostname:
            return name,None,'domain changed'
        def ver(s):
            m=re.search(v,s)
            return tuple(map(int,m[0].split('.'))) if m else ()
        if ver(new)<ver(old): return name,None,'older version'
        with (urlopen(new,timeout=10) if name=='VLC' else request(new)) as r:
            if not r.url.startswith('https://'): raise ValueError('insecure redirect')
            if name=='HandBrake':
                file=new.split('file=')[1]
                tag=file.split('-')[1]
                if f'https://github.com/HandBrake/HandBrake/releases/download/{tag}/{file}' not in r.read(200000).decode(errors='ignore'):
                    raise ValueError('missing installer')
            elif r.read(2)!=(b'PK' if new.endswith('.zip') else b'MZ'):
                raise ValueError('unexpected file type')
        return name,new if old!=new else None,''
    except Exception as exc:
        return name,None,type(exc).__name__

def check(pair):
    i,url=pair
    i=names.get(url,i)
    for method in ('HEAD','GET'):
        try:
            with request(url,method) as r:
                if not r.url.startswith('https://'): return f'#{i} insecure redirect'
                return ''
        except HTTPError as e: reason=str(e.code)
        except Exception as e: reason='TLS' if 'CERTIFICATE_VERIFY_FAILED' in str(e) else type(e).__name__
    return f'#{i} {urlsplit(url).hostname} — {reason}'

def report_rows(errors, reasons):
    def records(text):
        rows=[]
        for block in re.split(r'\bname:\s*"',text)[1:]:
            name=block.split('"',1)[0]
            urls=re.findall(r'link:\s*"(https://[^"]+)"',block)
            for url in urls:
                label=name
                if len(urls)>1:
                    label+=' · '+('Веб-версия' if '.github.io/' in url else 'Программа')
                rows.append((name,label,url))
        return rows
    old=records(original)
    new=records(catalog)
    assert len(old)==len(new)==len(errors)
    return [dict(name=label,old=old[i][2],url=url,auto=name in repos or name in sites or name=='Node.js v25',
                 error=errors[i].split()[-1] if errors[i] else '',reason=reasons.get(name,''))
            for i,(name,label,url) in enumerate(new)]

reasons={}
report=['## Проверка ссылок AppHub']
with cf.ThreadPoolExecutor(6) as pool:
    for name,new,err in pool.map(update,[*repos,*sites,'Node.js v25']):
        if new:
            old=addresses[name]
            if catalog.count('"'+old+'"')!=1: raise ValueError(name)
            catalog=catalog.replace('"'+old+'"','"'+new+'"')
            report.append(f'- Обновлено — {name} → {new}')
        elif err:
            reasons[name]=err
            report.append(f'- Проверь релиз {name} ({err})')
    links=re.findall(r'link:\s*"(https://[^"]+)"',catalog)
    if not links: raise ValueError('empty catalog')
    if len(links)!=len(re.findall(r'link:\s*"https://',original)): raise ValueError('catalog size changed')
    report.append(f'### Проверено ссылок — {len(links)}')
    names={url:name for name,url in addresses.items()}
    report.append('Отказ в доступе (403) может быть ограничением для роботов. Проверь такие ссылки в браузере.')
    errors=list(pool.map(check,enumerate(links,1)))
    problems=[s for s in errors if s]
    Path('checks.json').write_text(json.dumps(report_rows(errors,reasons),ensure_ascii=False),encoding='utf8')
    report.extend('- '+p for p in problems)
    report.append(f'Требуют проверки — {len(problems)}')
if catalog!=original:
    page.write_text(source.replace(original,catalog,1),encoding='utf8')
print('\n'.join(report))
if os.getenv('GITHUB_STEP_SUMMARY'):
    with open(os.environ['GITHUB_STEP_SUMMARY'],'a',encoding='utf8') as out:
        print('\n'.join(report),file=out)
