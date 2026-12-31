export * as SkillSearch from "./search.js"

import { rankByText, type RankByTextOptions } from "@quati/codemode"
import type { Skill } from "../skill.js"

export const limit = 5

const unaccented = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")

/** Common function words in the languages skills are requested in; matches are descriptions written in English. */
const stopwords = new Set(
  `a o e as de da do das dos em no na nos nas um uma uns umas para por com sem que se nao mais mas como quando muito muita seu sua seus suas meu minha meus minhas nosso nossa nossos nossas este esta estes estas esse essa esses essas aquele aquela aquilo isso isto ele ela eles elas eu tu voce voces me te lhe nos vos ao aos ate apos antes depois entre sobre sob pelo pela pelos pelas num numa nem so ja tambem era foi ser tem ter ha sao estao faca facam deste desta neste nesta dele dela deles delas qual quais quem onde porque pois entao assim cada outro outra outros outras todo toda todos todas mesmo mesma mesmos mesmas algum alguma alguns algumas nenhum nenhuma bastante pouco pouca demais cujo cuja cujos cujas seja sejam seria seriam pode podem poderia deve devem deveria faz fazer feito fazendo vou vai vamos vao estou estamos tenho temos sera serao foram tinha tiver esteja estejam podia
a an the and or of to in on for with without that this these those is are was were be been being it its as at by from into over under not no yes if when how what which who whom whose your you we they he she his her their our my me us them i do does did can could should would will just about more most less least very also only than then there here so up out off again further once during before after above below between through each few other some such own same too please skill skills
el la los las un una unos unas de del al a y o en con sin que se por para como cuando mas pero su sus mi mis tu tus nuestro nuestra este esta estos estas ese esa esos esas es son fue ser estar estan hay no si lo le les nos me te muy ya tambien desde hasta entre sobre bajo durante antes despues cada otro otra todo toda todos todas mismo misma algun alguna ningun ninguna
le la les un une des de du au aux et ou en dans sur sous avec sans que qui se pour par comme quand mais son sa ses mon ma mes ton ta tes notre nos votre vos leur leurs ce cette ces cet est sont etait etre avoir ai as ont pas ne plus tres aussi deja encore entre avant apres chaque autre tout toute tous toutes meme quelque aucune aucun
der die das den dem des ein eine einen einem einer und oder in im an am auf aus bei mit ohne von vom zu zum zur fur uber unter zwischen vor nach wahrend dass wenn wie was wer wo warum aber auch nur noch schon sehr mehr als sich sie er es wir ihr ich du mein meine dein deine sein seine ihre unser unsere euer eure nicht kein keine ist sind war waren haben hat hatte wurde werden wird kann konnen muss mussen soll sollen will wollen
il lo la i gli le un uno una di del dello della dei degli delle a al allo alla ai agli alle e o in nel nello nella nei negli nelle con senza per tra fra su sul sullo sulla sui sugli sulle che chi cui se come quando dove perche ma anche solo ancora gia molto piu meno questo questa questi queste quello quella quelli quelle suo sua suoi sue mio mia miei mie nostro nostra vostro vostra loro non si sono era essere avere ha hanno ho hai ogni altro altra altri altre tutto tutta tutti tutte stesso stessa`.split(
    /\s+/,
  ),
)

const options: RankByTextOptions = { stopwords, minWordLength: 2, crossLanguage: true }

export const eligible = (skills: ReadonlyArray<Skill.Info>) =>
  skills.filter(
    (skill): skill is Skill.Info & { description: string } =>
      skill.description !== undefined && skill.autoinvoke !== false,
  )

const textOf = (skill: Skill.Info & { description: string }) => ({
  id: unaccented(skill.id),
  name: unaccented(skill.name),
  description: unaccented(skill.description),
})

export const rank = (skills: ReadonlyArray<Skill.Info>, query: string) =>
  rankByText(eligible(skills), unaccented(query), textOf, options)

/** Ranks the request as one query, so short filler clauses cannot outvote the substantive part. */
export const suggest = (
  skills: ReadonlyArray<Skill.Info>,
  text: string,
  max = Number.POSITIVE_INFINITY,
) => rankByText(eligible(skills), unaccented(text), textOf, options).slice(0, max)
