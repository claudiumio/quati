//! A linha de status do Quati: fica fixa em cima da caixa de mensagem e diz, em primeira pessoa, o que ele está
//! fazendo, há quanto tempo, ou por que parou.

use quati_i18n::{plural, t};
use quati_kernel::Slot;
use quati_kit::model::{Assistant, Message, Part, Pending, ToolStatus, Transcript};
use quati_ui::quati::{Pose, mascote};
use rune::{El, LiveRegion, LiveText, TextStyle, Tx, WakeKey, col, el, row, text};
use session_view::TimelineHost;
use session_view::activity::rules::current_name;
use session_view::run_state::{LiveActivity, SessionRunState, duracao};
use session_view::working::Waiting;

use crate::App;
use crate::palette::Pal;

const VERBO: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
const ALVO: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
const TEMPO: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0).features("\"tnum\"");
const ALTURA: f32 = 44.0;
const ACORDA: WakeKey = WakeKey::new(0x7175_6174_695f_7374);
/// Depois disso pensando, ele avisa que ainda está pensando.
const DEMORA: i64 = 15_000;

pub(crate) static RELOGIO: Slot<Relogio> = Slot::new();

/// O tempo da tarefa em curso, sem contar o que passou esperando a pessoa.
/// shortcut: guarda só a conversa aberta; trocar de conversa no meio esquece as esperas dela.
#[derive(Default)]
pub(crate) struct Relogio {
    turno: String,
    inicio: i64,
    esperou: i64,
    esperando: Option<i64>,
    pensando: Option<i64>,
    texto: Option<LiveText>,
    segundo: i64,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Tom { Normal, Vivo, Ruim }

#[derive(PartialEq, Hash, Debug)]
struct Linha { verbo: String, alvo: String, tom: Tom, pose: u8, rodando: bool, tempo: bool }

fn linha(verbo: impl Into<String>, alvo: impl Into<String>, pose: Pose) -> Linha {
    Linha { verbo: verbo.into(), alvo: alvo.into(), tom: Tom::Normal, pose: pose as u8, rodando: true, tempo: false }
}

fn ultimo_turno<'a>(t: &'a Transcript, revert: Option<&str>) -> Option<(&'a str, &'a [Message])> {
    let fim = t.visible_len(revert);
    let ini = t.prev_turn_boundary_before(fim).unwrap_or(0);
    let turno = &t.messages[ini..fim];
    Some((turno.first()?.id(), turno))
}

fn passos(turno: &[Message]) -> impl DoubleEndedIterator<Item = &Assistant> {
    turno.iter().filter_map(|m| if let Message::Assistant(a) = m { Some(a) } else { None })
}

/// O que ele faz agora, pela última chamada em aberto do passo atual.
fn fazendo(a: Option<&Assistant>) -> Linha {
    let pensando = || linha(t!("rune.quati.status.pensando"), "", Pose::Anda);
    let Some(a) = a else { return pensando() };
    let aberta = a.parts.iter().rev().find_map(|p| match p {
        Part::Tool(f) if matches!(f.status, ToolStatus::Running | ToolStatus::Pending) => Some(f),
        _ => None,
    });
    let Some(f) = aberta else {
        return match a.parts.last() {
            Some(Part::Text { .. }) if a.completed.is_none() => linha(t!("rune.quati.status.escrevendo"), "", Pose::Anda),
            _ => pensando(),
        };
    };
    let entrada = &f.payload.summary().input;
    let caminho = || entrada.path().map(nome).unwrap_or_default().to_owned();
    let entre_aspas = |v: Option<&str>| v.filter(|v| !v.is_empty()).map(|v| format!("“{}”", uma_linha(v))).unwrap_or_default();
    match current_name(&f.name) {
        "read" | "list" => linha(t!("rune.quati.status.lendo"), caminho(), Pose::Fareja),
        "webfetch" => linha(t!("rune.quati.status.lendo"), entrada.url().unwrap_or_default(), Pose::Fareja),
        "skill" => linha(t!("rune.quati.status.lendo"), f.payload.summary().skill_name().unwrap_or_default(), Pose::Fareja),
        "glob" | "grep" | "codemode_search" => {
            linha(t!("rune.quati.status.procurando"), entre_aspas(entrada.pattern().or_else(|| entrada.query())), Pose::Fareja)
        }
        "websearch" => linha(t!("rune.quati.status.procurandoWeb"), entre_aspas(entrada.query()), Pose::Fareja),
        "edit" | "write" | "patch" => linha(t!("rune.quati.status.editando"), caminho(), Pose::Anda),
        "shell" => linha(t!("rune.quati.status.rodando"), uma_linha(entrada.command().unwrap_or_default()), Pose::Anda),
        "execute" => linha(t!("rune.quati.status.rodando"), t!("rune.quati.status.script"), Pose::Anda),
        "todowrite" => linha(t!("rune.quati.status.plano"), "", Pose::Anda),
        outra => linha(t!("rune.quati.status.usando"), outra, Pose::Anda),
    }
}

fn nome(caminho: &str) -> &str { session_view::tools::file_name(caminho) }
fn uma_linha(s: &str) -> String { s.split_whitespace().collect::<Vec<_>>().join(" ") }

/// Como a última tarefa acabou.
fn acabou(turno: &[Message], esperou: i64) -> Option<Linha> {
    let ultimo = passos(turno).next_back()?;
    if let Some(erro) = ultimo.error() {
        return Some(Linha { tom: Tom::Ruim, rodando: false, ..linha(t!("rune.quati.status.travei"), uma_linha(&session_view::erro_no_idioma(erro.to_owned())), Pose::Parado) });
    }
    let fim = ultimo.completed.get()?;
    let inicio = passos(turno).next()?.created;
    let mut arquivos: Vec<&str> = passos(turno).flat_map(|a| a.changed().iter().map(String::as_str)).collect();
    if arquivos.is_empty() {
        arquivos = passos(turno).flat_map(|a| &a.parts).filter_map(|p| match p {
            Part::Tool(f) if f.status == ToolStatus::Completed && matches!(current_name(&f.name), "edit" | "write" | "patch") => {
                f.payload.summary().input.path()
            }
            _ => None,
        }).collect();
    }
    arquivos.sort_unstable();
    arquivos.dedup();
    let alvo = if arquivos.is_empty() { String::new() } else { plural!("rune.quati.status.editados", arquivos.len()) };
    let tempo = duracao(((fim - inicio - esperou) / 1000).max(1));
    Some(Linha { rodando: false, ..linha(t!("rune.quati.status.terminei", tempo = tempo), alvo, Pose::Dorme) })
}

/// Para que ele precisa da pessoa.
fn para_que(s: &App, sessao: &str) -> String {
    for p in s.pending_for(sessao) {
        let Pending::Permission { action, resources, .. } = p else { continue };
        let alvo = uma_linha(resources.first().map_or("", String::as_str));
        return match action.as_str() {
            "shell" => t!("rune.quati.status.paraRodar", alvo = alvo),
            "edit" => t!("rune.quati.status.paraEditar", alvo = nome(&alvo)),
            "read" => t!("rune.quati.status.paraLer", alvo = nome(&alvo)),
            "external_directory" => t!("rune.quati.status.paraSair").to_owned(),
            outra => t!("rune.quati.status.paraUsar", alvo = outra),
        };
    }
    t!("rune.quati.status.paraResponder").to_owned()
}

/// A linha da conversa aberta, ou nada enquanto ela não tem o que contar.
fn atual(s: &App, sessao: &str) -> Option<Linha> {
    let l = estado(s, sessao)?;
    let tempo = l.rodando && s.kernel.slots.try_untracked(&RELOGIO).is_some_and(|r| r.segundo >= 1);
    Some(Linha { tempo, ..l })
}

fn estado(s: &App, sessao: &str) -> Option<Linha> {
    let relogio = s.kernel.slots.try_untracked(&RELOGIO);
    let revert = s.session_revert(sessao).map(str::to_owned);
    let no_turno = |f: &dyn Fn(&str, &[Message]) -> Option<Linha>| {
        TimelineHost::with_transcript(s, sessao, |t| ultimo_turno(t, revert.as_deref()).and_then(|(id, m)| f(id, m))).flatten()
    };
    match s.run_state(sessao) {
        SessionRunState::Running(a) => Some(match a {
            LiveActivity::Preparing(palavras) => linha(palavras, "", Pose::Anda),
            LiveActivity::WaitingUser(quem) => Linha {
                tom: Tom::Vivo,
                rodando: false,
                ..linha(
                    t!("rune.quati.status.preciso"),
                    if quem == Waiting::Approval { para_que(s, sessao) } else { t!("rune.quati.status.paraResponder").to_owned() },
                    Pose::Parado,
                )
            },
            LiveActivity::Retrying => linha(t!("rune.quati.status.tentando"), t!("rune.quati.status.tentandoAlvo"), Pose::Parado),
            LiveActivity::WaitingSubagents { count } if count > 0 => {
                linha(t!("rune.quati.status.esperando"), plural!("rune.quati.status.ajudantes", count), Pose::Parado)
            }
            _ => {
                let l = no_turno(&|_, m| Some(fazendo(passos(m).next_back().filter(|a| a.completed.get().is_none()))))
                    .unwrap_or_else(|| fazendo(None));
                let demora = relogio.is_some_and(|r| r.pensando.is_some_and(|desde| TimelineHost::now_ms_untracked(s) - desde >= DEMORA));
                if demora && l.verbo == t!("rune.quati.status.pensando") {
                    Linha { verbo: t!("rune.quati.status.aindaPensando").to_owned(), ..l }
                } else {
                    l
                }
            }
        }),
        SessionRunState::Stopping | SessionRunState::Interrupted => {
            Some(Linha { rodando: false, ..linha(t!("rune.quati.status.parei"), t!("rune.quati.status.pareiAlvo"), Pose::Parado) })
        }
        SessionRunState::Idle => {
            no_turno(&|id, m| acabou(m, relogio.filter(|r| r.turno == id).map_or(0, |r| r.esperou)))
        }
    }
}

/// Anda com o relógio da conversa aberta e acorda a janela uma vez por segundo enquanto ele conta.
pub(crate) fn poll(s: &mut App, tx: &mut Tx) -> bool {
    let sessao = TimelineHost::active_session_id(s).map(str::to_owned);
    let estado = sessao.as_deref().map(|id| s.run_state(id));
    let (Some(sessao), Some(SessionRunState::Running(a))) = (sessao, estado) else { return false };
    let agora = TimelineHost::now_ms_untracked(s);
    let revert = s.session_revert(&sessao).map(str::to_owned);
    let (turno, criado) = TimelineHost::with_transcript(s, &sessao, |t| {
        ultimo_turno(t, revert.as_deref()).map(|(id, m)| (id.to_owned(), passos(m).next().map(|a| a.created).filter(|c| *c > 0)))
    })
    .flatten()
    .unwrap_or_default();
    let pensando = atual(s, &sessao).is_some_and(|l| l.rodando && l.alvo.is_empty() && l.pose == Pose::Anda as u8);
    let r = s.kernel.slots.get_mut(&RELOGIO);
    if r.turno != turno {
        *r = Relogio { turno, inicio: criado.unwrap_or(agora), segundo: -1, ..Relogio::default() };
    }
    let espera = matches!(a, LiveActivity::WaitingUser(_));
    match (espera, r.esperando) {
        (true, None) => r.esperando = Some(agora),
        (false, Some(desde)) => {
            r.esperou += agora - desde;
            r.esperando = None;
        }
        _ => {}
    }
    let demorava = r.pensando.is_some_and(|desde| agora - desde >= DEMORA + 1000);
    r.pensando = pensando.then(|| r.pensando.unwrap_or(agora));
    let demora = r.pensando.is_some_and(|desde| agora - desde >= DEMORA);
    let passou = (r.esperando.unwrap_or(agora) - r.inicio - r.esperou).max(0);
    let comecou = r.segundo < 1 && passou >= 1000;
    if r.segundo != passou / 1000 {
        r.segundo = passou / 1000;
        r.texto.get_or_insert_with(|| LiveText::new("")).set(duracao(r.segundo));
    }
    if !espera && tx.window_visible() {
        tx.wake_at_key(ACORDA, tx.clock() + (1000 - passou % 1000).max(20) as f64 / 1000.0);
    }
    comecou || (demora && !demorava)
}

/// A linha numa região própria, que só se refaz quando o que ela diz muda. O relógio anda sem refazer nada.
pub(crate) fn regiao(s: &App, p: &Pal) -> Option<El> {
    let l = atual(s, TimelineHost::active_session_id(s)?)?;
    let selo = (p.theme, p.generation, p.dark, quati_i18n::locale().id(), session_view::style::dock_w().to_bits(), &l);
    Some(rune::region_with("quati-status-room", selo, || {
        col().transition(rune::Transition::none()).w_full().items_center().child(desenha(s, p, &l))
    }))
}

fn desenha(s: &App, p: &Pal, l: &Linha) -> El {
    let quieto = s.reduced_motion() || TimelineHost::software_decorative_reduced(s);
    let pose = match l.pose {
        2 => Pose::Dorme,
        _ if quieto => Pose::Parado,
        0 => Pose::Anda,
        1 => Pose::Fareja,
        _ => Pose::Parado,
    };
    let cor = match l.tom { Tom::Normal => p.text, Tom::Vivo => p.accent, Tom::Ruim => p.danger };
    let falado = if l.alvo.is_empty() { l.verbo.clone() } else { format!("{} {}", l.verbo, l.alvo) };
    let tempo = s.kernel.slots.try_untracked(&RELOGIO).filter(|_| l.tempo).and_then(|r| {
        let tempo = text(duracao(r.segundo)).font(TEMPO).color(p.muted).live_text_reflow(r.texto.as_ref()?);
        Some(row().key("tempo").a11y_hidden().instant_changes().child(tempo))
    });
    row().key("quati-status").w_full().max_w(session_view::style::dock_w()).h(ALTURA).px(6.0).gap(12.0).center_y()
        .role("status").label(falado).live_region(LiveRegion::Polite)
        .child(el().key("quati").size(52.0, 36.0).child(mascote(p, pose, 2)))
        .child(row().key("frase").grow(1.0).shrink().min_w(0.0).gap(6.0).center_y().a11y_hidden()
            .child(text(l.verbo.clone()).key("verbo").font(VERBO).color(cor))
            .children((!l.alvo.is_empty()).then(|| {
                text(l.alvo.clone()).key("alvo").font(ALVO).color(p.muted).shrink().min_w(0.0).truncate()
            })))
        .children(tempo)
}
