// O plugin GitHub: os pull requests do projeto na aba Pull requests da barra lateral direita, um
// por aba também, o PR da branch ao lado do título da sessão e os links de PR no chat. Quem fala
// com o GitHub é o gh da pessoa, e só depois que ela liga; o que pede escrita (comentar, fazer
// merge) continua no GitHub.

const plugin = require("@quati/plugin");

module.exports = plugin.defineWindow((ctx) => {
    const App = ctx.GetService("App");
    const ligado = ctx.GetService("Store").Value("ligado", false);
    const env = {
        ligado,
        liga(sim) {
            ligado.Set(sim);
        },
    };

    // A aba, o indicador da sessão e os links do chat vivem no conversation; a web não tem gh.
    if (App.Platform !== "web") require("./conversation")(ctx, env);
});
