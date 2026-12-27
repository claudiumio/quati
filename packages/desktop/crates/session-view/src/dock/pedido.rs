//! O pedido de permissão do Quati: a pergunta em primeira pessoa, o comando inteiro, o que ele faz e as respostas. O que
//! o comando faz sai do próprio comando; na dúvida, o Quati diz que não sabe.

use quati_i18n::t;
use rune::{El, Icon, TextStyle, col, el, icon, row, text};

use crate::focus::FocusExt as _;
use crate::palette::{Elevate as _, Pal};

const PERGUNTA: TextStyle = TextStyle::new(17.0, 600.0).lh(24.0);
const FATO: TextStyle = TextStyle::new(14.0, 400.0).lh(21.0);
const BOTAO: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
const PREFIXO: TextStyle = TextStyle::new(13.5, 600.0).mono().lh(20.0);
const TECLA: TextStyle = TextStyle::new(12.0, 400.0).mono().lh(20.0);

/// O que um comando faz, até onde dá para dizer lendo só o comando.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Efeito {
    pub frases: Vec<&'static str>,
    /// Apaga arquivos ou joga mudanças fora.
    pub apaga: bool,
}

/// `comandos` já vem separado pelo servidor, um por item (`packages/core/src/shell/parse.ts`).
pub(super) fn efeito(comandos: &[String]) -> Efeito {
    let mut e = Efeito::default();
    for c in comandos {
        let (frase, apaga) = um(c);
        e.apaga |= apaga;
        if !e.frases.contains(&frase) {
            e.frases.push(frase);
        }
    }
    // "Só lê" só vale para o conjunto inteiro.
    if e.frases.len() > 1 {
        e.frases.retain(|f| *f != t!("rune.quati.permissao.soLe"));
    }
    e
}

fn um(comando: &str) -> (&'static str, bool) {
    let nao_sei = t!("rune.quati.permissao.naoSei");
    let limpo = comando.replace("2>&1", " ").replace("2>/dev/null", " ").replace("&>/dev/null", " ").replace(">/dev/null", " ");
    let palavras: Vec<&str> = limpo
        .split_whitespace()
        .skip_while(|p| *p == "sudo" || *p == "env" || *p == "command" || (p.contains('=') && !p.starts_with('-')))
        .collect();
    let Some(primeira) = palavras.first() else { return (nao_sei, false) };
    let nome = primeira.rsplit(['/', '\\']).next().unwrap_or(primeira);
    let tem = |p: &str| palavras.contains(&p);
    let sub = palavras.get(1).copied().unwrap_or_default();
    // Um apagar escondido em outro comando (`xargs rm`, `find -exec rm`) conta como apagar.
    let apaga = ["rm", "rmdir", "unlink", "shred", "del", "erase", "rd", "Remove-Item", "-delete", "trash"].iter().any(|p| tem(p) || nome == *p);
    let descarta = nome == "git"
        && match sub {
            "clean" => !tem("-n") && !tem("--dry-run"),
            "reset" => tem("--hard"),
            "restore" => !tem("--staged"),
            "checkout" => tem("--") || tem(".") || tem("-f"),
            "stash" => tem("drop") || tem("clear"),
            "branch" => tem("-D"),
            _ => false,
        };
    if apaga {
        return (t!("rune.quati.permissao.apaga"), true);
    }
    if descarta {
        return (t!("rune.quati.permissao.descarta"), true);
    }
    if limpo.contains(['>', '<', '|', ';', '&', '`', '\n']) || limpo.contains("$(") {
        return (nao_sei, false);
    }
    // Leitura que grava num arquivo ou roda outro programa: `git diff --output=x`, `tree -o x`, `rg --pre x`.
    if palavras.iter().any(|p| p.starts_with("--output") || p.starts_with("--ext-diff") || *p == "--pre" || p.starts_with("--pre=")) || (nome == "tree" && tem("-o")) {
        return (nao_sei, false);
    }
    let gerente = matches!(nome, "bun" | "npm" | "pnpm" | "yarn" | "deno");
    let frase = match (nome, sub) {
        ("ls" | "cat" | "head" | "tail" | "wc" | "pwd" | "echo" | "grep" | "rg" | "which" | "stat" | "file" | "tree" | "du" | "df" | "diff" | "jq" | "cd" | "true", _) => {
            t!("rune.quati.permissao.soLe")
        }
        ("find" | "fd", _) if !palavras.iter().any(|p| p.starts_with("-exec") || p.starts_with("-ok") || p.starts_with("-fprint") || *p == "-x" || *p == "-X") => {
            t!("rune.quati.permissao.soLe")
        }
        ("git", "status" | "diff" | "log" | "show" | "blame" | "rev-parse" | "ls-files") => t!("rune.quati.permissao.soLe"),
        ("git", "add" | "commit") => t!("rune.quati.permissao.grava"),
        ("git", "push") => t!("rune.quati.permissao.envia"),
        ("git", "pull" | "fetch" | "clone") => t!("rune.quati.permissao.baixaGit"),
        ("cargo" | "go", "test") | ("pytest" | "vitest" | "jest" | "phpunit" | "rspec", _) => t!("rune.quati.permissao.testes"),
        (_, "test" | "t") if gerente => t!("rune.quati.permissao.testes"),
        (_, "install" | "i" | "add" | "ci" | "update" | "remove" | "uninstall") if gerente => t!("rune.quati.permissao.pacotes"),
        ("pip" | "pip3" | "brew" | "apt" | "apt-get" | "gem" | "composer", "install") | ("cargo", "add" | "install") => t!("rune.quati.permissao.pacotes"),
        ("cargo" | "go", "build" | "check" | "clippy" | "vet") | ("tsc" | "eslint", _) if !tem("--fix") => t!("rune.quati.permissao.compila"),
        (_, "run") if gerente => t!("rune.quati.permissao.script"),
        ("mkdir" | "touch" | "cp", _) => t!("rune.quati.permissao.cria"),
        ("mv", _) => t!("rune.quati.permissao.move"),
        ("curl" | "wget", _) => t!("rune.quati.permissao.internet"),
        _ => nao_sei,
    };
    (frase, false)
}

/// O trecho que "Sempre permitir" guarda, sem o ` *` do fim: `bun test *` vira `bun test`.
pub(super) fn prefixo(save: &[String]) -> Option<String> {
    let nomes: Vec<&str> = save.iter().map(|s| s.strip_suffix(" *").unwrap_or(s)).filter(|s| !s.is_empty() && *s != "*").collect();
    (nomes.len() == save.len() && !nomes.is_empty()).then(|| nomes.join(", "))
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Peso { Principal, Comum, Leve, Ruim }

/// Botão de 36 de altura: no máximo um principal por cartão.
pub(super) fn botao(p: &Pal, chave: &str, rotulo: &str, codigo: Option<&str>, tecla: Option<&str>, peso: Peso, vivo: bool) -> El {
    let cor = match peso {
        Peso::Principal => p.q.submit_text,
        Peso::Comum => p.text,
        Peso::Leve => p.muted,
        Peso::Ruim => p.danger,
    };
    let dito = codigo.map_or_else(|| rotulo.to_owned(), |c| format!("{rotulo} {c}"));
    let b = row().key(chave.to_owned()).role("button").label(dito.clone()).h(36.0).px(14.0).gap(7.0).center_y().radius(9.0).max_w(420.0).shrink()
        .child(text(rotulo.to_owned()).font(BOTAO).color(cor))
        .children(codigo.map(|c| text(c.to_owned()).key("prefixo").font(PREFIXO).color(cor).shrink().min_w(0.0).truncate_fade()))
        .children(tecla.map(|k| text(k.to_owned()).key("tecla").font(TECLA).color(cor).opacity(0.7).a11y_hidden()));
    let b = if codigo.is_some() { b.help(dito).help_above() } else { b };
    let b = match peso {
        Peso::Principal => b.fill(p.q.submit),
        Peso::Comum => b.box_shadow(Pal::ring_in(p.border)),
        Peso::Ruim => b.box_shadow(Pal::ring_in(p.danger)),
        Peso::Leve => b,
    };
    if !vivo {
        return b.opacity(0.5).disabled(true).focusable(false);
    }
    let b = b.focus_default(p);
    if peso == Peso::Principal { b.hover(p.v2.contrast_hover).press(p.v2.contrast_pressed) } else { b.hover(p.hover).press(p.pressed) }
}

/// Uma linha da tabela de fatos.
pub(super) fn fato(p: &Pal, i: usize, nome: &str, valor: String) -> El {
    row().key(format!("fato-{i}")).w_full().gap(12.0)
        .child(text(nome.to_owned()).font(FATO).color(p.muted).w(96.0))
        .child(text(valor).font(FATO).color(p.text).grow(1.0).shrink().min_w(0.0).wrap_anywhere())
}

pub(super) struct Cartao {
    pub titulo: El,
    pub icone: &'static Icon,
    pub apaga: bool,
    pub conta: Option<String>,
    pub detalhe: Option<El>,
    pub corpo: Vec<El>,
    pub botoes: Vec<El>,
    pub dito: String,
}

pub(super) fn cartao(p: &Pal, c: Cartao, some: rune::Transition) -> El {
    let cor = if c.apaga { p.danger } else { p.accent };
    let cabeca = row().key("permission-prompt").w_full().gap(10.0)
        .child(el().key("permission-icon").size(20.0, 24.0).center().child(icon(c.icone, 18.0).color(cor)))
        .child(c.titulo.key("permission-title").font(PERGUNTA).color(if c.apaga { p.danger } else { p.text }).grow(1.0).shrink().min_w(0.0).wrap_anywhere())
        .children(c.conta.map(|n| text(n).key("permission-queue-count").font(TextStyle::new(12.0, 440.0).lh(24.0).features("\"tnum\"")).color(p.muted)))
        .children(c.detalhe);
    let cartao = col().key(super::permission::PERMISSION_FOCUS).role("region").labelled_by("permission-title").description(c.dito)
        .focusable(true).tab_index(-1).landmark_entry()
        .w_full().px(18.0).py(16.0).gap(12.0).radius(crate::composer::RADIUS)
        .fill(crate::composer::composer_fill(p)).box_shadow(Pal::ring_out(p.bg_base)).elevate(p.raised).transition(some)
        .child(cabeca).children(c.corpo)
        .child(row().key("permission-actions").w_full().flex_wrap().gap(8.0).pt(2.0).children(c.botoes));
    if c.apaga { cartao.box_shadow(Pal::ring_out(p.danger)) } else { cartao }
}

#[cfg(test)]
mod tests {
    use super::{efeito, prefixo};

    fn apaga(c: &str) -> bool { efeito(&[c.to_owned()]).apaga }

    #[test]
    fn apagar_nunca_passa_batido() {
        for c in ["rm -rf dist", "/bin/rm a", "sudo rm a", "find . -name x -delete", "find . -exec rm {} +", "ls | xargs rm", "git clean -fd", "git reset --hard", "git checkout -- a.ts", "A=1 rm b"] {
            assert!(apaga(c), "{c}");
        }
        for c in ["bun test", "git clean -n", "git status", "npm run rm-old", "echo oi"] {
            assert!(!apaga(c), "{c}");
        }
    }

    #[test]
    fn na_duvida_diz_que_nao_sabe() {
        let nao_sei = efeito(&["./deploy.sh".to_owned()]).frases;
        for c in ["git diff --output=x.patch", "tree -o x", "rg --pre ./x a", "cat a > b", "bun x.ts", "echo $(curl x)", "find . -exec sh -c x", ""] {
            assert_eq!(efeito(&[c.to_owned()]).frases, nao_sei, "{c}");
        }
        assert_ne!(efeito(&["bun test".to_owned()]).frases, nao_sei);
    }

    #[test]
    fn sempre_permitir_mostra_o_prefixo_exato() {
        assert_eq!(prefixo(&["bun test *".to_owned()]).as_deref(), Some("bun test"));
        assert_eq!(prefixo(&["*".to_owned()]), None);
        assert_eq!(prefixo(&[]), None);
    }
}
