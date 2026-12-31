import argparse, json, re, unicodedata, collections
from classification_evidence import evaluate_assignments
from pathlib import Path
root = Path(__file__).resolve().parents[1]
voc = root / 'vocabulary'
docs = root / 'docs'
parser = argparse.ArgumentParser(description="Validate the released vocabulary and render its human-readable edition.")
parser.add_argument("--previous-vocabulary", type=Path, help="Verify that all IDs in the previous release remain present")
args = parser.parse_args()

def unique_object(pairs):
    result = dict(pairs)
    assert len(result) == len(pairs), "Duplicate JSON object keys"
    return result

def read_json(path):
    return json.loads(path.read_text(), object_pairs_hook=unique_object)

v = read_json(voc/'scholarly-vocabulary.json')
ts=v['terms']; by_id={t['id']:t for t in ts}; by_label={t['label']:t for t in ts}
facs={f['id']:f for f in v['facets']}
counts=collections.Counter(t['facet'] for t in ts)
def norm(s): return ' '.join(unicodedata.normalize('NFKC',s).casefold().split())
assert len(ts)==len(by_id)==len(by_label)==v['term_count']
assert len(facs) == len(v['facets'])
if args.previous_vocabulary:
    previous = read_json(args.previous_vocabulary)
    assert {t["id"] for t in previous["terms"]} <= by_id.keys()
    assert all(by_id[t["id"]]["facet"] == t["facet"] for t in previous["terms"])
    assert previous["facets"] == v["facets"]
assert len({norm(t['label']) for t in ts})==len(ts)
assert set(counts)==set(facs)
required={'id','label','facet','definition','scope_note','aliases','broader','implies','related','authority_refs'}
all_names={}
for t in ts:
    assert required<=set(t),t
    assert re.fullmatch(r'[a-z]+\.[a-z0-9-]+',t['id']),t
    assert t['facet'] in facs and all(isinstance(t[k],str) and t[k].strip() for k in ['id','label','definition','scope_note'])
    for field in ['aliases','broader','implies','related','authority_refs']:
        assert isinstance(t[field],list)
    for field in ['broader','implies','related','geographical_scope']:
        values=t.get(field,[])
        assert len(set(values))==len(values) and set(values)<=set(by_id), (t['id'],field,values)
        assert t['id'] not in values
    assert set(t['implies'])<=set(t['broader'])
    assert all(by_id[p]['facet']=='geography' for p in t.get('geographical_scope',[]))
    for other in t['related']:
        assert t['id'] in by_id[other]['related'],(t['id'],other)
    for name in [t['label']]+t['aliases']:
        assert norm(name) not in all_names, (name,t['id'],all_names.get(norm(name)))
        all_names[norm(name)]=t['id']
    for a in t['authority_refs']:
        assert {'scheme','identifier','uri','verification_source','relationship','verified_on'}<=set(a)
        assert a['scheme']=='GND' and a['identifier'] in {'11851136X','11852111X','11855123X','118629743'}
        assert a['identifier'] in a['verification_source']
    if t['facet']!='chronology' and 'historical_dates' in t:
        assert t['historical_dates']['inherit_calendar'] is False
    if 'period_candidate_years' in t:
        years = t['period_candidate_years']
        assert t['facet'] == 'period' and len(years) == 2
        assert all(type(year) is int for year in years)
        assert 1 <= years[0] <= years[1] <= 2099
# An annotated geographic expression may also be a controlled alias if it
# retains that alias's target alongside the geographic interpretation.
contextual = {}
exact_aliases = {norm(a): t["id"] for t in ts for a in t["aliases"]}
canonical = {norm(t["label"]): t["id"] for t in ts}
for row in v["contextual_search_expressions"]:
    expression = norm(row["expression"])
    candidates = row["candidate_term_ids"]
    rule = row.get("title_geography")
    assert expression and expression not in contextual
    assert expression not in exact_aliases or (rule and exact_aliases[expression] in candidates)
    assert candidates and len(set(candidates)) == len(candidates) and set(candidates) <= by_id.keys()
    assert row["scope_note"].strip()
    if expression in canonical:
        assert canonical[expression] in candidates
    if rule is not None:
        assert set(rule) <= {"term_id", "years", "context"}
        assert rule["term_id"] in candidates and by_id[rule["term_id"]]["facet"] == "geography"
        if "years" in rule:
            assert len(rule["years"]) == 2 and all(type(y) is int for y in rule["years"])
            assert 1 <= rule["years"][0] <= rule["years"][1] <= 2099
        if "context" in rule:
            assert "years" in rule and rule["context"] and all(isinstance(c, str) and c.strip() for c in rule["context"])
    contextual[expression] = candidates

def closure(id,edge,trail=()):
    assert id not in trail,('cycle',trail,id,edge)
    result=set()
    for p in by_id[id][edge]:
        result.add(p); result.update(closure(p,edge,trail+(id,)))
    return result
for t in ts:
    for edge in ['broader','implies']: closure(t['id'],edge)
    if t['facet']!='chronology':
        assert all(by_id[p]['facet']!='chronology' for p in closure(t['id'],'implies'))
    if t['facet']=='geography':
        assert all(by_id[p]['facet']=='geography' for p in closure(t['id'],'implies'))
def implied(name):return {by_id[p]['label'] for p in closure(by_label[name]['id'],'implies')}
assert {'Germany','Europe'}<=implied('Bavaria')
assert 'Germany' not in implied('Silesia') and 'Poland' not in implied('Silesia')
assert 'Germany' not in implied('Prussia') and 'Russia' not in implied('East Prussia')
assert not {'Poland','Germany','Russia'}&implied('Danzig')
assert not {'Poland','Germany','Russia'}&implied('Breslau')
assert not {'Russia','Germany','Poland'}&implied('East Prussia')
assert not {'Turkey','Europe','Asia','Africa'}&implied('Ottoman Empire')
assert not {'Russia','Europe','Asia'}&implied('Soviet Union')
assert 'Germany' not in implied('German Colonial Empire')
assert 'United Kingdom' not in implied('British Empire')
assert 'Fascism' not in implied('National Socialism')
assert 'Nazi Period' not in implied('National Socialism') and 'National Socialism' not in implied('Nazi Period')
assert {'Military History','Medicine','History of Medicine'}<=implied('Military Medicine')
assert 'Gender' in implied('Masculinity')
assert {'Disability','Veterans'}<=implied('Disabled Veterans')
assert 'Second World War' in implied('Eastern Front (Second World War)')
assert 'First World War' in implied('Western Front (First World War)')
assert 'Normandy Campaign' not in implied('Battle of Stalingrad')
# Regression checks for review-driven changes.
expected = {
    "Aztec Empire": {"North America"},
    "Maya Region": {"North America"},
    "Racial Citizenship": {"Citizenship", "Race"},
    "War Injuries": {"Military History"},
    "Vocational Rehabilitation": {"Disability", "Rehabilitation", "Labor History"},
    "Pensions": {"Welfare"},
    "Veteran Reintegration": {"Veterans", "Military History"},
    "German Idealism": {"Idealism"},
    "Large Language Models": {"Language Models", "Natural Language Processing"},
    "Racial Hygiene": {"Eugenics"},
    "Expulsion of Germans": {"Forced Migration", "Migration"},
    "Aktion T4": {"Nazi Murder of Disabled People", "Mass Violence"},
    "Nazi Genocide of Roma and Sinti": {"Genocide"},
    "Forced Sterilization": {"Sterilization"},
    "Military Comradeship": {"Military Culture"},
    "Recognition of States": {"International Relations"},
    "Monetary History": {"Economic History"},
    "Victims": {"Victims and Survivors"},
    "Survivors": {"Victims and Survivors"},
    "First Battle of the Marne (1914)": {"First World War"},
    "Second Battle of the Marne (1918)": {"First World War"},
}
for label, required_parents in expected.items():
    assert required_parents <= implied(label), label
for label, forbidden in {
    "Aztec Empire": {"Central America"},
    "Maya Region": {"Central America"},
    "Antisemitism": {"Race", "Racism"},
    "Anti-Jewish Persecution": {"Race", "Racism", "Racial Persecution"},
    "Rehabilitation": {"Disability", "Medicine", "Health Care"},
    "Disability Classification": {"Legal Status"},
    "War Injuries": {"Military Medicine", "Medicine"},
    "Pensions": {"Social Insurance"},
    "Veteran Reintegration": {"Veterans' Affairs", "Welfare"},
    "Transfer History": {"Transnational History"},
    "Network Analysis (Historical Method)": {"Digital History"},
    "Writing Style": {"Academic Writing"},
    "Slavery": {"Labor History", "Forced Labor"},
    "Documentary Edition": {"Primary Source Collection"},
    "Imagined Communities": {"National Identity"},
    "Coloniality": {"Imperialism"},
    "State Capacity": {"State Formation"},
    "National Socialism": {"Political Ideologies"},
    "Nazi Murder of Disabled People": {"Aktion T4", "Holocaust"},
    "Nazi Genocide of Roma and Sinti": {"Holocaust"},
    "Victims": {"Survivors"},
    "Berlin Airlift": {"Berlin Blockade"},
    "Berlin Blockade": {"Berlin Airlift"},
}.items():
    assert not (forbidden & implied(label)), label
for expression, labels in {
    "Battle of the Marne": {"First Battle of the Marne (1914)", "Second Battle of the Marne (1918)"},
    "Britain": {"Great Britain", "United Kingdom", "British Empire", "British Isles"},
    "War Disabled": {"Disabled Veterans", "Disabled Soldiers", "War Disability"},
    "Flucht und Vertreibung": {"Expulsion of Germans", "Refugees and Displacement", "Forced Migration"},
}.items():
    assert {by_id[i]["label"] for i in contextual[norm(expression)]} == labels
assert all(norm(word) not in all_names for word in ["Britain", "Hanover", "Tsarist Russia", "BIS", "WHO", "UN", "Battle of the Marne", "Kriegserfahrung", "Postcolonial Studies"])
# Check all decades, including the additional contemporary bins.
for d in range(1800,2030,10):
    t=by_label[f'{d}s']
    assert t['historical_dates']['start']=={'year':d,'era':'CE'}
    assert t['historical_dates']['end']=={'year':d+9,'era':'CE'}
    century = {18:"19th",19:"20th",20:"21st"}[d//100]
    assert implied(f'{d}s')=={f'{century} Century'}
cal=[t for t in ts if t['facet']=='chronology' and 'Century' in t['label']]
covered=set()
for t in cal:
    d=t['historical_dates']
    def signed(y): return y['year'] if y['era']=='CE' else -y['year']
    start,end=signed(d['start']),signed(d['end'])
    ys=set(range(start,end+1))
    assert not (covered&ys),t['id']
    assert 0 not in ys
    covered|=ys
assert covered==set(range(-5000,0))|set(range(1,2100))
assert len(cal)==71
assert by_label["Before 5000 BCE"]["historical_dates"]["end"] == {"year":5001,"era":"BCE"}

def names(ids):
    return ', '.join(by_id[x]['label'] for x in ids) if ids else 'None'

# Regressions for review-state propagation and independent evidence.
# The test graph has two distinct paths to a shared ancestor.
test_graph = {
    "a": {"implies": ["b", "c"]},
    "b": {"implies": ["d"]},
    "c": {"implies": ["d"]},
    "d": {"implies": ["e"]},
    "e": {"implies": []},
}
test = evaluate_assignments(test_graph, {"a": "direct a", "d": "direct d"}, {"b": "uncertain b"}, {"e": "rejected e"})
assert test["b"]["status"] == "uncertain"
assert test["b"]["blocked_inference_paths"] == [["a", "b"]]
assert test["d"]["status"] == "direct" and test["d"]["direct_evidence"] == "direct d"
assert test["d"]["inference_paths"] == [["a", "c", "d"]]
assert test["e"]["status"] == "rejected" and len(test["e"]["blocked_inference_paths"]) == 2
assert not test["e"]["inference_paths"]
test = evaluate_assignments(test_graph, {"a":"direct a"}, {"b":"hold", "c":"hold"})
assert "d" not in test and "e" not in test
test = evaluate_assignments(test_graph, {"d":"independent evidence"})
assert test["d"]["status"] == "direct" and test["e"]["status"] == "inherited"
for decisions in [({"unknown":"evidence"}, {}, {}), ({"a":"yes"}, {"a":"maybe"}, {})]:
    try:
        evaluate_assignments(test_graph, *decisions)
    except ValueError:
        pass
    else:
        raise AssertionError("Invalid review decision was accepted")

lines=['# Scholarly History Vocabulary','',f'Reviewed version **{v["vocabulary_version"]}** · **{len(ts):,} terms** · created {v["created"]}.','',
       'Each term has a stable ID and definition. Contextual expressions are listed separately and require evidence-led selection. Terms appear once under a representative broader heading in their primary facet. All broader links and additional relationships are listed explicitly. **Inherits** shows the only automatic parents. Reference links occur on verified authority entries. See [provenance and licensing](provenance.md) for attribution and review boundaries.','',
       '| Facet | Terms |','|---|---:|']
for f in v['facets']: lines.append(f'| {f["name"]} | {counts[f["id"]]:,} |')
lines.extend([f'| **Total** | **{len(ts):,}** |','','## Classification rules',''])
lines.extend(f'{i}. {r}' for i,r in enumerate(v['classification_rules'],1))
lines.extend(["", "## Contextual search expressions", "", "These expressions nominate candidates for review. A canonical label that is also a contextual expression remains usable in a controlled ID or label selection field.", "", "| Expression | Candidate terms | Scope |", "|---|---|---|"])
for row in v["contextual_search_expressions"]:
    rule = row.get("title_geography")
    title_note = ""
    if rule:
        title_note = f" Eligible title geography — {names([rule['term_id']])}."
        if "years" in rule:
            start, end = rule["years"]
            title_note += f" Requires title dates within {start}–{end}" + (" or a historical cue in an undated title." if rule.get("context") else ".")
    lines.append(f"| {row['expression']} | {names(row['candidate_term_ids'])} | {row['scope_note']}{title_note} |")
for f in v['facets']:
    fid=f['id']; arr=[t for t in ts if t['facet']==fid]
    lines.extend(['',f'## {f["name"]} ({len(arr)})','',f['definition']+' '+f['assignment_rule'],''])
    children=collections.defaultdict(list)
    for t in arr:
        parent=next((p for p in t['broader'] if by_id[p]['facet']==fid),None)
        children[parent].append(t)
    def key(t):
        if fid=='chronology':
            h=t['historical_dates']
            if 'start' not in h:return -100000
            y=h['start']; return -y['year'] if y['era']=='BCE' else y['year']
        return t['label'].casefold()
    def render(t,depth):
        indent='  '*depth
        lines.append(f'{indent}- **{t["label"]}** · {t["id"]} — {t["definition"]}')
        detail=[]
        if t['aliases']: detail.append('Aliases — '+', '.join(t['aliases']))
        if t['broader']: detail.append('Broader — '+names(t['broader'])+'; Inherits — '+names(t['implies']))
        if t['related']: detail.append('Related — '+names(t['related']))
        if 'historical_dates' in t: detail.append('Dates — '+t['historical_dates']['display'])
        if t.get('geographical_scope'): detail.append('Geographic context — '+names(t['geographical_scope']))
        if t.get('period_candidate_years'):
            start, end = t['period_candidate_years']
            detail.append(f'Candidate retrieval dates — {start}–{end} CE')
        if t['scope_note']!=f['assignment_rule']: detail.append('Use — '+t['scope_note'])
        if t['authority_refs']: detail.extend(f'[{a["scheme"]} {a["identifier"]}]({a["verification_source"]})' for a in t['authority_refs'])
        if detail: lines.append(f'{indent}  '+' | '.join(detail))
        for child in sorted(children[t['id']],key=key): render(child,depth+1)
    for t in sorted(children[None],key=key): render(t,0)
(docs/'scholarly-vocabulary.md').write_text('\n'.join(lines)+'\n')
unique_markdown_count=sum(1 for line in lines if re.match(r'^\s*- \*\*.+?\*\* · [a-z]+\.',line))
assert unique_markdown_count==len(ts),(unique_markdown_count,len(ts))
qa={'terms':len(ts),'counts_by_facet':dict(counts),'alias_count':sum(len(t['aliases']) for t in ts),'broader_edges':sum(len(t['broader']) for t in ts),'inheritance_edges':sum(len(t['implies']) for t in ts),'association_pairs':sum(len(t['related']) for t in ts)//2,'authority_refs':sum(len(t['authority_refs']) for t in ts),'contextual_expressions':len(contextual),'vocabulary_version':v['vocabulary_version'],'markdown_terms':unique_markdown_count,'calendar_centuries':len(cal),'calendar_decades':sum(t['facet']=='chronology' and re.fullmatch(r'\d+s',t['label']) is not None for t in ts),'all_checks':'passed'}
print(json.dumps(qa,indent=2))
