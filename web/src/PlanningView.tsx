import { useViewFilters } from "./useViewFilters";
import { tr, uiLocale } from "./i18n.mjs";
import React,{useEffect,useMemo,useState} from 'react';
import {get, type Row} from './api';
import { ItemIcon } from './InventoryViews';
import { LevelTarget } from './LevelTarget';
import { equippedWeapon, exactWeaponGoalKeys, goalChoices, goalRow, maximumWeaponLevel } from './goal-targets.mjs';
import { GoalPicker, type GoalChoice } from './GoalPicker';
import {groupPlannerResources} from './planner-resources.mjs';
import { PlannerResourceTable } from './PlannerResourceTable';
import {allocateGoals} from './allocation.mjs';
import {progressionReference} from './progression.mjs';
import {plannerGoalsUrl, plannerPresetName, plannerPresetStorageKey, plannerPresetsUrl, type PlannerPreset} from './planner-presets';
import { MAX_TRACKED_RESOURCES, PLANNER_SELECTION_CHANGED, setTrackedResources, removePresetTracking, useTrackedResources } from './resource-hud';
const n=(v:number)=>v.toLocaleString(uiLocale);
type PlannerProps = {profile:string;tick:number;data:any;catalog:any;requestedGoal?:GoalChoice;onRequestHandled:()=>void;openMaterial:(id:number)=>void;openEntity:(row:Row)=>void};

export function Planner(props: PlannerProps) {
  const storageKey = plannerPresetStorageKey(props.profile);
  const [presets, setPresets] = useState<PlannerPreset[]>([]);
  const [selected, setSelected] = useState(() => localStorage.getItem(storageKey) ?? "default");
  const [generation, resetGoals] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [editor, setEditor] = useState<{id?:string;name:string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = plannerPresetsUrl(props.profile);
  const active = presets.find(preset => preset.id === selected) ?? presets.find(preset => preset.id === "default");
  useEffect(() => {
    const controller = new AbortController();
    get<{presets:PlannerPreset[]}>(endpoint, controller.signal)
      .then(data => setPresets(data.presets))
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [endpoint]);

  function choose(id:string) {
    setEditor(null);
    setConfirming(false);
    setSelected(id);
    localStorage.setItem(storageKey, id);
    window.dispatchEvent(new Event(PLANNER_SELECTION_CHANGED));
  }

  async function deletePreset() {
    if (!active || busy || !confirming) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {method:"POST",
        headers:{"Content-Type":"application/json","X-Vision-Control":"1"},
        body:JSON.stringify({...active, delete:true})});
      if (!response.ok) throw Error();
      const {promoted} = await response.json();
      removePresetTracking(props.profile, active.id, promoted);
      setPresets(previous => {
        const remaining = previous.filter(p => p.id !== active.id);
        return remaining.length ? remaining.map(p => p.id === promoted ? {...p,id:"default"} : p)
          : [{id:"default",name:"Основной"}];
      });
      resetGoals(n => n+1);
      choose("default");
    } catch {
      setError(tr("Не удалось удалить пресет. Обновите список и повторите попытку."));
    } finally {setBusy(false);}
  }

  async function savePreset() {
    if (!editor || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {method:"POST",
        headers:{"Content-Type":"application/json","X-Vision-Control":"1"},
        body:JSON.stringify(editor)});
      const result = await response.json();
      if (!response.ok) throw Error(result.error?.message ?? tr("Не удалось сохранить пресет."));
      const preset: PlannerPreset = result;
      setPresets(previous => [...previous.filter(item => item.id !== preset.id), preset]);
      choose(preset.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : tr("Не удалось сохранить пресет."));
    } finally {setBusy(false);}
  }

  return <>
    <div className="planner-presets">
      <label>{tr("Пресет ")}<select value={active?.id ?? ""} disabled={!active || busy} onChange={e=>choose(e.target.value)}>
        {presets.map(preset => <option key={preset.id} value={preset.id}>{plannerPresetName(preset)}</option>)}
      </select></label>
      <button type="button" disabled={!active || busy || confirming} onClick={()=>setEditor({name:""})}>{tr("Новый пресет")}</button>
      {active && <button type="button" disabled={busy || confirming} onClick={()=>setEditor(active)}>{tr("Переименовать")}</button>}
      {active && !confirming && <button type="button" className="danger" disabled={busy}
        onClick={()=>{setEditor(null);setConfirming(true);}}>{presets.length === 1 ? tr("Очистить пресет") : tr("Удалить пресет")}</button>}
    </div>
    {active && confirming && <div className="planner-presets" role="alert">
      <span>{presets.length === 1
        ? tr("Удалить все цели из «{0}» и вернуть название по умолчанию?", plannerPresetName(active))
        : tr("Удалить пресет «{0}» вместе со всеми его целями?", plannerPresetName(active))}</span>
      <button type="button" disabled={busy} onClick={()=>setConfirming(false)}>{tr("Отмена")}</button>
      <button type="button" className="danger" disabled={busy} onClick={()=>void deletePreset()}>{tr("Удалить")}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {editor && <form className="planner-presets" onSubmit={e=>{e.preventDefault();void savePreset();}}>
      <label>{tr("Название пресета ")}<input autoFocus required maxLength={64} value={editor.name}
        onChange={e=>setEditor({...editor,name:e.target.value})} /></label>
      <button disabled={busy || !editor.name.trim()}>{tr("Сохранить")}</button>
      <button type="button" disabled={busy} onClick={()=>setEditor(null)}>{tr("Отмена")}</button>
    </form>}
    {active && <PresetGoals key={active.id+":"+generation} {...props} preset={active.id} />}
  </>;
}

function PresetGoals({profile,tick,data,catalog,requestedGoal,onRequestHandled,preset,openMaterial,openEntity}:PlannerProps & {preset:string}) {
  const trackedIds = useTrackedResources(profile, preset);
  const [goals,setGoals]=useState<any[]>([]),[draft,setDraft]=useState<any>(null),[error,setError]=useState(''),[reload,setReload]=useState(0),[busy,setBusy]=useState(false);
  const [pickerOpen,setPickerOpen]=useState(false),[loaded,setLoaded]=useState(false);
  const [{hideCollected}, updateFilters] = useViewFilters(profile+".planner", {hideCollected:false as boolean});
  const [focusedGoal,setFocusedGoal]=useState<string|null>(null);
  const goalCards=React.useRef(new Map<string,HTMLElement>());
  const draftForm=React.useRef<HTMLFormElement>(null);
  const reservedWeapons=useMemo(()=>exactWeaponGoalKeys(goals),[goals]);
  const rowFor=(values:any)=>values?goalRow(values,catalog,data,reservedWeapons):undefined;
  const matches=(goal:any, choice:GoalChoice)=>goal.values.collection===choice.collection&&
    (goal.values.entity_key===choice.entity_key||rowFor(goal.values)?.entity_key===choice.entity_key);
  useEffect(()=>{const c=new AbortController();get(plannerGoalsUrl(profile,preset),c.signal).then(v=>{setGoals(v.goals);setLoaded(true);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return ()=>c.abort();},[profile,preset,tick,reload]);
  const choices=useMemo<GoalChoice[]>(()=>goalChoices(data,catalog),[data,catalog]);
  const name=(v:any)=>v.avatar_id?(catalog.avatarNames[v.avatar_id]??tr("Персонаж {0}", v.avatar_id)):(catalog.names[v.item_id]??tr("Оружие {0}", v.item_id));
  const allocation=useMemo(()=>allocateGoals(goals,catalog,data),[goals,catalog,data]);
  const tracked = new Set(trackedIds.filter(id => allocation.materials.some(material => material.id === id)));
  const visibleMaterial=(m:{id:number;missing:number|null;crafted?:number})=>
    !hideCollected||tracked.has(m.id)||m.missing!==0||Boolean(m.crafted);
  function toggleTracked(id:number) {
    if (tracked.has(id)) tracked.delete(id);
    else if (tracked.size < MAX_TRACKED_RESOURCES) tracked.add(id);
    setTrackedResources(profile, preset, [...tracked]);
  }
  const plans=allocation.plans;
  const targetKeys = useMemo(() => new Set(goals.flatMap(({values}) => [
    `${values.collection}:${values.entity_key}`,
    `${values.collection}:${goalRow(values,catalog,data,reservedWeapons)?.entity_key}`,
  ])),[data,catalog,goals,reservedWeapons]);
  const linkedWeaponKeys = useMemo(() => new Set(goals
    .filter(goal => goal.values.collection === "characters" && goal.values.equipped_weapon)
    .map(goal => equippedWeapon(data,goalRow(goal.values,catalog,data)?.entity_key)?.entity_key)),[data,catalog,goals]);
  const materialName = (id:number) => catalog.names[id] ?? tr("Предмет {0}", id);
  function item(id:number) {
    const label = materialName(id);
    return <button className="planner-item-link" type="button" onClick={()=>openMaterial(id)}>
      <ItemIcon icon={catalog.items?.[id]?.icon} rarity={catalog.rarities[id]??catalog.items?.[id]?.rarity} />
      <span>{label}</span>
    </button>;
  }
  async function save(body:any) {
    setBusy(true);setError('');
    try {const r=await fetch(`/api/v1/profiles/${profile}/goals`,{method:'POST',headers:{'Content-Type':'application/json','X-Vision-Control':'1'},body:JSON.stringify({...body,preset_id:preset})});const v=await r.json();if(!r.ok)throw Error(v.error?.message??tr("Не удалось сохранить цель."));setDraft(null);setLoaded(false);setReload(x=>x+1);}
    catch(e){setError(e instanceof Error?e.message:tr("Ошибка сохранения."));}finally{setBusy(false);}
  }
  function select(choice:GoalChoice) {
    const existing=goals.find(g=>matches(g,choice));
    if(existing){setDraft({...existing});return;}

    const v=choice.values;const ref=progressionReference(v,catalog);
    const current=Number(v.level??v.props?.['4001']?.ival??1),asc=Number(v.ascension??v.props?.['1002']?.ival??0);
    setDraft({values:{collection:choice.collection,entity_key:choice.entity_key,level:current,ascension:asc,skill_depot_id:v.avatar_id?Number(v.skill_depot_id):null,talents:Object.fromEntries((ref?.talents??[]).filter((t:any)=>v.skill_levels?.[t.skillId]!==undefined).map((t:any)=>[t.skillId,Number(v.skill_levels?.[t.skillId]??1)])),priority:goals.length},choice});
  }
  useEffect(()=>{
    if(!loaded||!requestedGoal)return;
    const choice=choices.find(row=>row.collection===requestedGoal.collection&&row.entity_key===requestedGoal.entity_key);
    const existing=goals.find(goal=>matches(goal,requestedGoal));
    const linked=requestedGoal.collection==='weapons' && plans.find(({linkedFrom})=>
      linkedFrom&&equippedWeapon(data,rowFor(linkedFrom.values)?.entity_key)?.entity_key===requestedGoal.entity_key);
    if(existing||linked){
      setDraft(null);
      setFocusedGoal((existing??(linked&&linked.goal)).goal_id);
    } else if(choice)select(choice);
    else setError(tr("Цель больше не доступна в текущем профиле."));
    onRequestHandled();
  },[loaded,requestedGoal,choices,onRequestHandled]);
  useEffect(()=>{
    if(!focusedGoal)return;
    const card=goalCards.current.get(focusedGoal);
    card?.focus({preventScroll:true});
    card?.scrollIntoView({block:'start'});
    setFocusedGoal(null);
  },[focusedGoal]);
  const draftKey=draft?.values.entity_key;
  useEffect(()=>{if(draftKey)draftForm.current?.querySelector('summary')?.focus();},[draftKey]);
  const draftRow=rowFor(draft?.values)??draft?.choice;
  const characterDraft=draft?.values.collection==='characters';
  const weapon=characterDraft?equippedWeapon(data,draftRow?.entity_key):undefined;
  const change=(patch:Record<string,unknown>)=>setDraft((d:any)=>({...d,values:{...d.values,...patch}}));
  function toggleWeapon(enabled:boolean) {
    if(enabled) {
      change({equipped_weapon:{level:Number(weapon?.values.level??1),ascension:Number(weapon?.values.ascension??0)}});
    } else {
      const values={...draft.values};
      delete values.equipped_weapon;
      setDraft({...draft,values});
    }
  }
  return <section>
    {error&&<p role="alert">{error}</p>}
    <button className="planner-picker-button" type="button" disabled={!loaded||busy} onClick={()=>setPickerOpen(true)}>{draft?tr("Изменить цель"):tr("Добавить цель")}</button>
    {pickerOpen&&<GoalPicker profile={profile} choices={choices.filter(choice=>!targetKeys.has(`${choice.collection}:${choice.entity_key}`) &&
        (choice.collection!=="weapons" || !linkedWeaponKeys.has(choice.entity_key)))}
      catalog={catalog} characters={data.collections.characters??[]} name={name}
      onClose={()=>setPickerOpen(false)} onSelect={choice=>{setPickerOpen(false);select(choice);}} />}
    {draft&&<form ref={draftForm} className="wish-pity-card" onSubmit={e=>{e.preventDefault();void save({goal_id:draft.goal_id,revision:draft.revision,values:draft.values});}}>
      <h3>{tr("Цели прокачки")}</h3>
      {draftRow&&<h4>{name(draftRow.values)}</h4>}
      <div className="goal-parameters">
        {characterDraft&&<section>
          <h4>{tr("Возвышение персонажа")}</h4>
          <LevelTarget value={draft.values} onChange={change} />
        </section>}
        {characterDraft&&Object.keys(draft.values.talents).length>0&&<section>
          <h4>{tr("Таланты")}</h4>
          {Object.entries(draft.values.talents).map(([id,level])=><label className="goal-talent" key={id}>
            {catalog.skillNames[id]??tr("Талант {0}", id)}
            <input aria-label={tr("Целевой базовый уровень: {0}", catalog.skillNames[id]??id)} type="number" min="1" max="10"
              value={Number(level)} onChange={e=>change({talents:{...draft.values.talents,[id]:e.target.valueAsNumber}})} />
          </label>)}
          <small>{tr("Требования талантов могут повысить расчётный уровень и возвышение.")}</small>
        </section>}
        {(!characterDraft||!draftRow?.unowned)&&<section>
          <h4>{tr("Оружие")}</h4>
          {characterDraft&&<label className="planner-hide-collected">
            <input type="checkbox" checked={!!draft.values.equipped_weapon} onChange={e=>toggleWeapon(e.target.checked)} />{tr(" Экипированное оружие")}</label>}
          {characterDraft&&draft.values.equipped_weapon&&<>
            <small>{weapon?name(weapon.values):tr("Экипированное оружие ещё не определено.")}</small>
            <LevelTarget value={draft.values.equipped_weapon} onChange={target=>change({equipped_weapon:target})} />
          </>}
          {!characterDraft&&<LevelTarget value={draft.values} max={maximumWeaponLevel(draftRow,catalog)} onChange={change} />}
        </section>}
        <label>{tr("Приоритет (меньше — выше) ")}<input aria-label={tr("Приоритет цели")} type="number" min="0" max="999" value={draft.values.priority} onChange={e=>change({priority:Number(e.target.value)})} /></label>
      </div>

      <button disabled={busy}>{tr("Сохранить цель")}</button> <button type="button" onClick={()=>setDraft(null)}>{tr("Отмена")}</button>
    </form>}
    {!goals.length&&<p>{tr("Пока нет целей. Выберите персонажа или оружие.")}</p>}
    {goals.length>0&&<>
      <h3>{tr("Распределение ресурсов")}</h3>
      <label className="planner-hide-collected"><input type="checkbox" checked={hideCollected} onChange={e=>updateFilters({hideCollected:e.target.checked})} />{tr(" Скрыть собранное")}</label>
      <p>{tr("Сначала выделяются материалы для прямых потребностей всех целей. Остаток идёт на крафт от низкой редкости к высокой. Если материала мало, его получают цели с меньшим числом приоритета.")}</p>
      {!catalog.crafting&&<p role="status">{tr("В выбранной версии справочника нет рецептов. Крафт не включён в расчёт.")}</p>}
      {allocation.partial&&<p role="status">{tr("Часть целей не удалось рассчитать. Для них материалы не выделены.")}</p>}
      <p>{tr("Книги и руда подбираются из запасов. Крафт учитывает сырьё и ранг приключений. Его стоимость добавляется к общей потребности в море.")}</p>
      {groupPlannerResources(allocation.materials.filter(visibleMaterial),catalog).map(group=><details className="planner-resource-group" key={group.key} open>
        <summary>{tr(group.title)}</summary>
        <PlannerResourceTable filterKey={profile+".summary."+group.key} rows={group.rows} summary name={materialName} item={item} tracked={tracked} toggleTracked={toggleTracked} />
      </details>)}
      {allocation.craftInputs.length>0&&<details className="craft-inputs"><summary>{tr("Сырьё выделено на крафт")}</summary><ul>{allocation.craftInputs.map(m=><li key={m.id}>{item(m.id)} × {n(m.count)}{tr(" · в запасе ")}{m.owned===null?tr("неизвестно"):n(m.owned)}</li>)}</ul><p>{tr("Это сырьё уже исключено из запаса для остальных целей.")}</p></details>}
      <div className="wish-pity-grid planner-goals">{plans.map(({goal:g,plan:p,materials,mora,ready,crafts,craftMora,linkedFrom},index)=>{
        const linkedOnly = g.goal_id.endsWith(':weapon');
        const row = linkedOnly
          ? equippedWeapon(data,rowFor(linkedFrom?.values)?.entity_key)
          : rowFor(g.values);
        const v = p.values ?? row?.values;
        const isCharacter = !!v?.avatar_id;
        const title = v ? name(v) : linkedFrom ? tr("Экипированное оружие") : tr("Цель");
        const icon = isCharacter ? catalog.avatarIcons?.[v.avatar_id] : catalog.items?.[v?.item_id]?.icon;
        const level = v?.level ?? v?.props?.['4001']?.ival;
        const ascension = v?.ascension ?? v?.props?.['1002']?.ival;
        const sameDepot = isCharacter && Number(v.skill_depot_id) === g.values.skill_depot_id;
        const talentIds = isCharacter ? [...new Set([
          ...(sameDepot ? progressionReference(v,catalog)?.talents.map((talent:any)=>talent.skillId) ?? [] : []),
          ...Object.keys(g.values.talents ?? {}),
        ])] : [];
        return <article className="wish-pity-card" key={g.goal_id} tabIndex={-1}
          ref={node=>{if(node)goalCards.current.set(g.goal_id,node);else goalCards.current.delete(g.goal_id);}}>
        <small>{tr("Очередь ")}{index+1}{tr(" · Приоритет ")}{linkedFrom?Math.min(g.values.priority,linkedFrom.values.priority):g.values.priority}</small>
        <h3>{row ? <button type="button" className="planner-item-link"
          onClick={()=>openEntity({...row,source_collection:linkedOnly?'weapons':g.values.collection})}>
          <ItemIcon icon={icon} rarity={isCharacter ? 0 : catalog.rarities[v?.item_id]} fallback={title.slice(0,1)} />
          <span>{title}</span>
        </button> : title}</h3>
        {linkedFrom&&<p>{tr("Оружие цели «")}{name(rowFor(linkedFrom.values)?.values??{})}»</p>}
        {v && <dl className="planner-progress">
          <dt>{tr("Сейчас")}</dt><dd>{tr("Ур. ")}{level ?? '—'}{tr(" · Возвышение ")}{ascension ?? '—'}</dd>
          {!p.complete && p.status!=='unknown' && <><dt>{tr("Цель")}</dt><dd>{tr("Ур. ")}{p.targetLevel}{tr(" · Возвышение ")}{p.targetAsc}</dd></>}
        </dl>}
        {talentIds.length > 0 && <div className="planner-talent-progress">
          <strong>{tr("Базовые уровни талантов")}</strong>
          <dl className="planner-progress">{talentIds.map(id=>{
            const current = sameDepot ? v.skill_levels?.[id] : undefined;
            const target = g.values.talents?.[id];
            return <React.Fragment key={id}>
              <dt>{catalog.skillNames[id]??tr("Талант {0}", id)}</dt>
              <dd>{current ?? '—'}{target != null && (current == null || Number(current) < target) && ` → ${target}`}</dd>
            </React.Fragment>;
          })}</dl>
        </div>}
        {row?.unowned&&<p>{tr("Расчёт с первого уровня. Цель ещё не получена.")}</p>}
        {((p.complete && !row?.unowned) || p.status==='unknown') && <p>{p.complete?tr("Цель достигнута"):p.reason}</p>}
        {p.status==='saved'&&<p>{tr("Расчёт по сохранённым данным.")}</p>}
        {p.requiredAdventureRank>0&&(p.currentRank===null||p.currentRank<p.requiredAdventureRank)&&<p>{tr("Для выполнения нужен ранг приключений ")}{p.requiredAdventureRank}.</p>}
        {p.status!=='unknown'&&!p.complete&&<>
          <p className={`upgrade-status ${ready?'ready':'shortage'}`}>{ready?(crafts.length&&!row?.unowned?tr("Можно выполнить после крафта"):tr("Все материалы выделены")):materials.some(m=>m.missing===null)||mora!.missing===null?tr("Запасы не подтверждены"):tr("Не все материалы выделены")}</p>
          <p>{p.experience>0&&<>{tr("Осталось опыта: ")}{n(p.experience)}. </>}{item(202)} {n(mora!.count)}{tr("; выделено ")}{mora!.allocated===null?tr("неизвестно"):n(mora!.allocated)}{tr("; не хватает ")}{mora!.missing===null?tr("неизвестно"):n(mora!.missing)}.</p>
          <PlannerResourceTable filterKey={profile+".goal."+g.goal_id} rows={materials.filter(visibleMaterial)} name={materialName} item={item} tracked={tracked} toggleTracked={toggleTracked} />
          {crafts.length>0&&<details className="craft-steps"><summary>{tr("Крафт: ")}{n(craftMora)}{tr(" моры")}</summary><ol>{crafts.map((step,i)=><li key={`${step.recipeId}:${i}`}>{item(step.inputId)} × {n(step.inputCount)} → {item(step.itemId)} × {n(step.count)}<br/><small>{n(step.mora)}{tr(" моры")}</small></li>)}</ol><p>{tr("Стоимость крафта включена в общую мору цели. Предметы появятся в инвентаре после крафта в игре.")}</p></details>}
        </>}
        {g.goal_id.endsWith(':weapon')
          ? <button disabled={busy} onClick={()=>setDraft({...linkedFrom})}>{tr("Изменить цель персонажа")}</button>
          : <><button disabled={busy} onClick={()=>setDraft({...g})}>{tr("Изменить")}</button> <button disabled={busy} onClick={()=>void save({goal_id:g.goal_id,revision:g.revision,delete:true})}>{tr("Удалить")}</button></>}
      </article>;})}</div>
    </>}
  </section>;
}
