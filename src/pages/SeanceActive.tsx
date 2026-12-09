import { useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useAppData } from '../context/AppDataContext'
import { SEANCES_TEMPLATES } from '../data/defaults'
import { dateDuJourISO, debutSemaineISO, genererId } from '../utils/date'
import { seanceEstReussie } from '../utils/seance'
import { FeuilleModale } from '../components/ui'
import type { SeanceLog, ExerciceLog, Difficulte } from '../types'

const AJUSTEMENT_KG = 2.5

const OPTIONS_DIFFICULTE: { valeur: Difficulte; emoji: string; label: string }[] = [
  { valeur: 'facile', emoji: '😌', label: 'Facile' },
  { valeur: 'normal', emoji: '🙂', label: 'Normal' },
  { valeur: 'dur', emoji: '😤', label: 'Dur' },
]

const REGEX_DATE_ISO = /^\d{4}-\d{2}-\d{2}$/

export default function SeanceActive() {
  const { templateId } = useParams()
  const [searchParams] = useSearchParams()
  const dateParam = searchParams.get('date')
  // La date choisie fait partie de la clé : la changer doit remonter le composant à zéro
  // (nouvelle recherche de log existant, nouvelle initialisation) exactement comme un
  // changement de templateId, plutôt que de laisser du state d'une autre date traîner.
  return <SeanceActiveInner key={`${templateId}-${dateParam || ''}`} />
}

function SeanceActiveInner() {
  const { templateId } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const modeAllege = searchParams.get('allegee') === '1'
  const { seancesLog, enregistrerSeanceLog, poidsParExercice, definirPoidsExercice } = useAppData()

  const template = SEANCES_TEMPLATES.find((s) => s.id === templateId)
  const aujourdHui = dateDuJourISO()
  const debutSemaine = debutSemaineISO(aujourdHui)
  const dateParam = searchParams.get('date')
  const dateChoisie = dateParam && REGEX_DATE_ISO.test(dateParam) ? dateParam : null
  // Date effective de la séance : celle explicitement choisie (pour saisir une séance
  // passée), sinon aujourd'hui comme avant.
  const dateSeance = dateChoisie || aujourdHui

  // Sans date explicite : on reprend la séance de ce type la plus récente CETTE SEMAINE (pas
  // seulement celle d'aujourd'hui), pour que "Revoir" depuis la page Entraînement rouvre bien
  // la séance déjà faite plus tôt dans la semaine plutôt que d'en recréer une vide. Avec une
  // date explicite (saisie d'une séance passée), on cherche un log existant pile ce jour-là.
  const logExistant = dateChoisie
    ? seancesLog.find((s) => s.seanceTemplateId === templateId && s.date === dateChoisie)
    : seancesLog
        .filter((s) => s.seanceTemplateId === templateId && s.date >= debutSemaine)
        .sort((a, b) => b.date.localeCompare(a.date))[0]

  function changerDate(nouvelleDate: string) {
    const params = new URLSearchParams(searchParams)
    if (nouvelleDate === aujourdHui) params.delete('date')
    else params.set('date', nouvelleDate)
    setSearchParams(params, { replace: true })
  }

  const [log, setLog] = useState<SeanceLog>(() => {
    if (!template) {
      if (logExistant) return logExistant
      return { id: genererId(), seanceTemplateId: 'A', date: dateSeance, termineeA: null, exercices: [] }
    }
    // Recompose à partir du template courant plutôt que de renvoyer logExistant tel quel :
    // si un exercice a été ajouté/retiré du programme depuis que cette séance a été commencée
    // (ex. gainage ajouté à la séance B), une correspondance par position (log.exercices[i])
    // décalerait tout ou ferait disparaître le nouvel exercice. On associe donc chaque
    // exercice du template à sa donnée existante par nom, et on crée une entrée vide pour
    // les nouveaux — le reste de la saisie déjà faite est conservé.
    const exercices: ExerciceLog[] = template.exercices.map((ex) => {
      const existant = logExistant?.exercices.find((e) => e.nom === ex.nom)
      // Reprise en douceur après une longue absence : une série de moins par exercice,
      // sans jamais descendre sous 2 (en dessous, l'exercice perd son intérêt).
      const nbSeries = modeAllege ? Math.max(2, ex.series - 1) : ex.series
      if (existant) {
        // Si le nombre de séries du template a changé depuis que cette séance a été
        // commencée (ex. programme passé de 3 à 5 séries), on ajuste le nombre de cases
        // à la valeur actuelle du template plutôt que de garder figé l'ancien nombre —
        // en conservant ce qui était déjà saisi dans les cases existantes.
        if (existant.sets.length === nbSeries) return existant
        const sets = Array.from({ length: nbSeries }, (_, i) => existant.sets[i] ?? { fait: false })
        return { ...existant, sets }
      }
      return {
        nom: ex.nom,
        poidsUtilise_kg: ex.poidsDuCorps ? undefined : poidsParExercice[ex.nom],
        sets: Array.from({ length: nbSeries }, () => ({ fait: false })),
      }
    })
    if (logExistant) return { ...logExistant, exercices }
    return {
      id: genererId(),
      seanceTemplateId: template.id,
      date: dateSeance,
      termineeA: null,
      exercices,
    }
  })

  const [etapeBilan, setEtapeBilan] = useState(false)
  const [infoOuverte, setInfoOuverte] = useState<number | null>(null)

  const progression = useMemo(() => {
    const totalSets = log.exercices.reduce((s, e) => s + e.sets.length, 0)
    const setsFaits = log.exercices.reduce((s, e) => s + e.sets.filter((x) => x.fait).length, 0)
    return totalSets > 0 ? Math.round((setsFaits / totalSets) * 100) : 0
  }, [log])

  // Séance précédente du même type dont au moins un exercice a été noté (facile/normal/dur),
  // pour proposer de recalculer les poids de la séance du jour à partir de ce ressenti.
  const seancePrecedenteNotee = useMemo(() => {
    if (!template) return null
    const precedente = seancesLog
      .filter((s) => s.seanceTemplateId === template.id && s.termineeA && s.id !== log.id)
      .sort((a, b) => b.date.localeCompare(a.date))[0]
    if (!precedente || !precedente.exercices.some((e) => e.difficulte)) return null
    return precedente
  }, [seancesLog, template, log.id])

  const [ajusteAutomatiquement, setAjusteAutomatiquement] = useState(false)

  // Dès l'ouverture d'une séance pas encore commencée cette semaine, on applique directement
  // l'augmentation de poids si la dernière séance était notée "facile" — pas la peine d'un
  // bouton à penser à cliquer pour ce cas-là. Rien ne bouge sinon (poids stable par défaut).
  useEffect(() => {
    if (logExistant || !seancePrecedenteNotee) return
    recalculerPoids().then((modifie) => setAjusteAutomatiquement(modifie))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!template) {
    return (
      <div className="screen">
        <button className="btn-ghost btn" onClick={() => navigate(-1)}>← Retour</button>
        <p>Séance introuvable.</p>
      </div>
    )
  }

  // Pour un circuit (ex. séance C) : une seule ligne de cases "tour" en bas, qui coche d'un
  // coup la série correspondante de TOUS les exercices — pas la peine de cocher chaque
  // exercice séparément puisqu'ils sont faits ensemble, tour après tour.
  async function toggleTour(iTour: number, repsParExercice: number[]) {
    const copie = structuredClone(log)
    const dejaFait = copie.exercices.every((e) => e.sets[iTour]?.fait)
    const faitMaintenant = !dejaFait
    copie.exercices.forEach((exLog, iEx) => {
      exLog.sets[iTour] = faitMaintenant ? { fait: true, reps: repsParExercice[iEx] } : { fait: false }
    })
    setLog(copie)
    await enregistrerSeanceLog(copie)
  }

  // Une case par série : on coche simplement quand la série prévue (ex: 15 reps) est faite,
  // sans avoir à ressaisir le nombre de répétitions à chaque fois.
  async function toggleSet(iEx: number, iSet: number, repsCible: number) {
    const copie = structuredClone(log)
    const faitMaintenant = !copie.exercices[iEx].sets[iSet].fait
    copie.exercices[iEx].sets[iSet] = faitMaintenant ? { fait: true, reps: repsCible } : { fait: false }
    setLog(copie)
    await enregistrerSeanceLog(copie)
  }

  // Pour un exercice tenu en temps (ex. gainage) où la même durée est systématiquement
  // reprise sur toutes les séries, une seule saisie remplit les sets.length cases d'un coup
  // au lieu de forcer à retaper la même valeur plusieurs fois.
  async function majRepsGroupe(iEx: number, valeur: number) {
    const copie = structuredClone(log)
    const reps = Number.isFinite(valeur) && valeur > 0 ? valeur : undefined
    copie.exercices[iEx].sets = copie.exercices[iEx].sets.map(() => ({ fait: reps !== undefined, reps }))
    setLog(copie)
    await enregistrerSeanceLog(copie)
  }

  async function majPoids(iEx: number, poids: number | undefined) {
    const copie = structuredClone(log)
    copie.exercices[iEx].poidsUtilise_kg = poids
    setLog(copie)
    await enregistrerSeanceLog(copie)
    if (poids !== undefined) await definirPoidsExercice(copie.exercices[iEx].nom, poids)
  }

  // Le poids ne bouge jamais tout seul par défaut : "dur" ou "normal" veut dire que c'est la
  // bonne charge pour l'instant (quitte à ce que ça demande un vrai effort), pas qu'il faut en
  // ajouter — une charge difficile mais réussie n'est pas forcément un signal de progression
  // possible, ça peut rester la limite confortable du moment. On augmente uniquement quand
  // c'était noté "facile" : c'est elle qui décide quand elle se sent prête à monter.
  async function recalculerPoids() {
    if (!seancePrecedenteNotee) return false
    const copie = structuredClone(log)
    let modifie = false
    for (const exLog of copie.exercices) {
      const exPrecedent = seancePrecedenteNotee.exercices.find((e) => e.nom === exLog.nom)
      if (exPrecedent?.difficulte !== 'facile' || exPrecedent.poidsUtilise_kg === undefined) continue
      exLog.poidsUtilise_kg = exPrecedent.poidsUtilise_kg + AJUSTEMENT_KG
      modifie = true
    }
    if (!modifie) return false
    setLog(copie)
    await enregistrerSeanceLog(copie)
    await Promise.all(
      copie.exercices
        .filter((e) => e.poidsUtilise_kg !== undefined)
        .map((e) => definirPoidsExercice(e.nom, e.poidsUtilise_kg as number))
    )
    return true
  }

  async function definirDifficulte(iEx: number, difficulte: Difficulte) {
    const copie = structuredClone(log)
    copie.exercices[iEx].difficulte = difficulte
    setLog(copie)
    await enregistrerSeanceLog(copie)
  }

  async function finaliserSeance() {
    const copie = structuredClone(log)
    copie.termineeA = new Date().toISOString()
    setLog(copie)
    await enregistrerSeanceLog(copie)
    navigate('/entrainement', { replace: true })
  }

  function terminerSeance() {
    if (!template) return
    // Si la séance est déjà terminée, on garde une mise à jour directe (pas besoin de
    // redemander le ressenti d'exercices déjà notés la première fois).
    if (log.termineeA) {
      finaliserSeance()
      return
    }
    // Pas de bilan de difficulté pour un circuit : poids du corps uniquement, pas de poids à
    // ajuster d'une séance à l'autre — la question n'aurait pas d'utilité ici.
    if (template.estCircuit) {
      finaliserSeance()
      return
    }
    const auMoinsUnExerciceFait = log.exercices.some((e) => e.sets.length > 0 && e.sets.every((s) => s.fait))
    if (!auMoinsUnExerciceFait) {
      finaliserSeance()
      return
    }
    setEtapeBilan(true)
  }

  return (
    <div className="screen">
      <button className="btn-ghost btn" onClick={() => navigate(-1)}>← Retour</button>
      <h1>{template.nom}</h1>
      <p className="muted">
        {template.estCircuit
          ? "On enchaîne les exercices à la suite, c'est un tour. Coche le tour une fois tous les exercices faits, puis recommence."
          : "On fait toutes les séries d'un exercice à la suite (avec repos entre chaque série), puis on passe au suivant — ce n'est pas un circuit."}
      </p>
      {template.lieu === 'salle' && (
        <p className="small muted" style={{ marginTop: -8 }}>
          💡 Pas d'échauffement avant ? Les premiers exercices sont placés exprès pour démarrer
          en douceur — n'hésite pas à faire la première série plus légère si besoin.
        </p>
      )}

      <div className="field" style={{ maxWidth: 180 }}>
        <label>Date de la séance</label>
        <input
          type="date"
          value={dateSeance}
          max={aujourdHui}
          onChange={(e) => e.target.value && changerDate(e.target.value)}
        />
      </div>
      {dateChoisie && dateChoisie !== aujourdHui && (
        <p className="small muted mt-0" style={{ marginTop: -8, marginBottom: 12 }}>
          Tu saisis une séance passée — elle sera enregistrée sur cette date, pas aujourd'hui.
        </p>
      )}

      {modeAllege && !logExistant && (
        <p className="small" style={{ fontWeight: 700, color: 'var(--pink-deep)', margin: '-8px 0 8px' }}>
          🌱 Reprise en douceur : une série de moins par exercice aujourd'hui.
        </p>
      )}

      <div className="card">
        <div className="progress-label-row">
          <span style={{ fontWeight: 800 }}>Progression</span>
          <span className="progress-sub">{progression}%</span>
        </div>
        <div className="progress-track">
          <div className="progress-fill green" style={{ width: `${progression}%` }} />
        </div>
      </div>

      {ajusteAutomatiquement && !log.termineeA && !etapeBilan && (
        <p className="small muted" style={{ marginTop: -4 }}>
          ⚡ Poids mis à jour automatiquement selon ta dernière séance.
        </p>
      )}
      {!ajusteAutomatiquement && seancePrecedenteNotee && !log.termineeA && !etapeBilan && (
        <button className="btn btn-outline" onClick={recalculerPoids}>
          🔄 Recalculer les poids selon la dernière séance
        </button>
      )}

      {etapeBilan ? (
        <>
          <p className="muted small">
            C'était comment ? Ça sert à ajuster les poids de la prochaine séance.
          </p>
          {log.exercices.map((exLog, iEx) => {
            const ex = template.exercices[iEx]
            if (!exLog.sets.every((s) => s.fait) || exLog.sets.length === 0) return null
            return (
              <div className="card" style={{ padding: 12, marginBottom: 8 }} key={ex.nom}>
                <h3 style={{ fontSize: '0.9rem', marginBottom: 6 }}>{ex.nom}</h3>
                <div className="segmented" style={{ marginBottom: 0 }}>
                  {OPTIONS_DIFFICULTE.map((option) => (
                    <button
                      key={option.valeur}
                      className={exLog.difficulte === option.valeur ? 'active' : ''}
                      onClick={() => definirDifficulte(iEx, option.valeur)}
                    >
                      {option.emoji} {option.label}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <button className="btn btn-primary mt-8" onClick={finaliserSeance}>
            Valider et terminer la séance
          </button>
        </>
      ) : (
        <>
          {template.exercices.map((ex, iEx) => {
            const exLog = log.exercices[iEx]
            const cibleReps = ex.repsMin === ex.repsMax ? `${ex.repsMin}` : `${ex.repsMin}-${ex.repsMax}`
            return (
              <div className="card" style={{ padding: 12, marginBottom: 8 }} key={ex.nom}>
                <div className="row-between" style={{ gap: 10, alignItems: 'center' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row gap-8" style={{ alignItems: 'center' }}>
                      <h3 style={{ fontSize: '0.95rem', margin: 0 }}>{ex.nom}</h3>
                      <button
                        className="btn-ghost btn-sm"
                        style={{ padding: '2px 8px', fontSize: '0.85rem', flexShrink: 0 }}
                        onClick={() => setInfoOuverte(iEx)}
                        aria-label={`Explications pour ${ex.nom}`}
                      >
                        ⓘ
                      </button>
                    </div>
                    <p className="muted small mb-0" style={{ fontSize: '0.75rem' }}>
                      {ex.series}×{cibleReps}
                      {ex.note ? ` (${ex.note})` : ''}
                    </p>
                  </div>
                  {!ex.poidsDuCorps && (
                    <input
                      type="number"
                      step="0.5"
                      value={exLog?.poidsUtilise_kg ?? ''}
                      onChange={(e) => majPoids(iEx, e.target.value === '' ? undefined : Number(e.target.value))}
                      onFocus={(e) => e.target.select()}
                      placeholder="kg"
                      title="Poids utilisé — mémorisé automatiquement pour la prochaine séance"
                      style={{ width: 56, flexShrink: 0, padding: '8px 6px', textAlign: 'center' }}
                    />
                  )}
                </div>
                {!template.estCircuit && (
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    {ex.note === 'en secondes' ? (
                      <input
                        type="number"
                        value={exLog?.sets[0]?.reps ?? ''}
                        onChange={(e) => majRepsGroupe(iEx, Number(e.target.value))}
                        onFocus={(e) => e.target.select()}
                        placeholder={cibleReps}
                        title={`Temps tenu (secondes) — remplit les ${ex.series} séries d'un coup`}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: 'center',
                          padding: '8px 4px',
                          borderRadius: 10,
                          border: `2px solid ${exLog?.sets.every((s) => s.fait) ? 'var(--success)' : 'var(--border)'}`,
                          background: exLog?.sets.every((s) => s.fait) ? '#eafaf0' : '#fff',
                          fontWeight: 700,
                        }}
                      />
                    ) : (
                      exLog?.sets.map((set, iSet) => (
                        <button
                          key={iSet}
                          type="button"
                          onClick={() => toggleSet(iEx, iSet, ex.repsMax)}
                          aria-pressed={set.fait}
                          title={`Série ${iSet + 1}${set.fait ? ' — faite' : ''}`}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            textAlign: 'center',
                            padding: '10px 4px',
                            borderRadius: 10,
                            border: `2px solid ${set.fait ? 'var(--success)' : 'var(--border)'}`,
                            background: set.fait ? '#eafaf0' : '#fff',
                            fontWeight: 700,
                            fontSize: '0.95rem',
                          }}
                        >
                          {set.fait ? '✓' : iSet + 1}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )
          })}

          {template.estCircuit && (
            <div className="card" style={{ padding: 12, marginBottom: 8 }}>
              <h3 style={{ fontSize: '0.95rem', marginBottom: 8 }}>Tours effectués</h3>
              <div style={{ display: 'flex', gap: 6 }}>
                {Array.from({ length: template.exercices[0]?.series ?? 0 }, (_, iTour) => {
                  const tourFait = log.exercices.every((e) => e.sets[iTour]?.fait)
                  return (
                    <button
                      key={iTour}
                      type="button"
                      onClick={() => toggleTour(iTour, template.exercices.map((e) => e.repsMax))}
                      aria-pressed={tourFait}
                      title={`Tour ${iTour + 1}${tourFait ? ' — fait' : ''}`}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        textAlign: 'center',
                        padding: '10px 4px',
                        borderRadius: 10,
                        border: `2px solid ${tourFait ? 'var(--success)' : 'var(--border)'}`,
                        background: tourFait ? '#eafaf0' : '#fff',
                        fontWeight: 700,
                        fontSize: '0.95rem',
                      }}
                    >
                      {tourFait ? '✓' : iTour + 1}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <button className="btn btn-primary mt-8" onClick={terminerSeance}>
            {seanceEstReussie(log) ? '✓ Séance terminée — mettre à jour' : 'Terminer la séance'}
          </button>
        </>
      )}

      <FeuilleModale ouverte={infoOuverte !== null} onFermer={() => setInfoOuverte(null)}>
        {infoOuverte !== null && (
          <div>
            <h3 style={{ marginTop: 0 }}>{template.exercices[infoOuverte].nom}</h3>
            <p className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Comment faire</p>
            <p className="small muted">{template.exercices[infoOuverte].description}</p>
            <p className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Muscles sollicités</p>
            <p className="small muted">{template.exercices[infoOuverte].muscles}</p>
            <p className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Intérêt de l'exercice</p>
            <p className="small muted">{template.exercices[infoOuverte].interet}</p>
            <p className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Si pas de machine / trop dur</p>
            <p className="small muted mb-0">{template.exercices[infoOuverte].alternative}</p>
          </div>
        )}
      </FeuilleModale>
    </div>
  )
}
