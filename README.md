# dalin.dev

My portfolio site: **[dalin.dev](https://dalin.dev)**. One static `index.html`, served by GitHub Pages, with no framework and no build step.

<p align="center">
  <a href="https://dalin.dev/#ask"><img src="./img/ask-panel.jpg" alt="The Ask the model panel on dalin.dev after one question: the hand-written answer on the left; on the right the classifier's network, its softmax over the answers and the training-loss curve; underneath, the words it read, the hidden layer, and the decision row by row." width="100%"></a>
</p>

<sub>A screenshot. On the site the network trains in your browser while you watch, and you can type your own question.</sub>

## Portfolio site 2026.3

The first screen is a question box. Behind it is a small neural network that trains from scratch in the visitor's browser and picks which of my hand-written answers fits the question, or says it doesn't know.

2026.3 rebuilt that panel around the network. In 2026.2 the classifier went last, behind keyword and similar-question matching, and several panels were simulated. Now the classifier decides, every number on screen is its own, and the score is measured on a blind test that ships with the repo.

### 01 · Ask the model

A visitor types a question about my work and gets an answer, next to a live picture of the network that picked it. There are no API calls and no large language model, and nothing typed leaves the browser.

It is a classifier, not a language model. The answers are written by hand ahead of time, so the page can't invent facts. It can still pick the wrong answer.

#### The network

A feed-forward classifier, trained in plain JavaScript when the page loads.

| Part | Size | Weights |
|---|---|---|
| Input | 8,192 hashed slots | none |
| Input → hidden | 8,192 × 64 | 524,288 |
| Hidden → output | 64 × 46 | 2,944 |
| Biases | 64 + 46 | 110 |
| **Total** | | **527,342** |

- **Input.** There is no vocabulary. Small words (the, do, you) are dropped. Each word left, each pair of neighbours and each word's letter triples is hashed to one of 8,192 slots. The letter triples are why a typo still lands close.
- **Hidden layer.** One layer of 64 ReLU units. The picture draws them as four columns of 16.
- **Output.** A softmax over 46 classes: my 45 answers and one "out of scope".
- **Training.** 6 passes over 6,213 question-and-answer pairs, with label smoothing 0.1 and a learning rate that falls from 0.32 to 0.07. That is between half a second and a second of compute on a laptop; the panel's title bar shows what it took on yours. On load it is paced over a second or two so the loss curve can be watched falling; ask a question meanwhile and it finishes at once.
- **A seeded start.** The random start is seeded, so every load trains the same network and the published score can be reproduced. `↻ retrain` throws the weights away and trains again from a fresh random seed.
- **Feedback.** 👍 and 👎 each run one real gradient step (learning rate 0.04, gradient clipped) on the question just asked. The steps are kept in `localStorage` (`dalin-lm-feedback-v1`, last 100) and replayed after training, on the next visit and after a retrain. A step made in another open tab is added to the same list, not written over. If the browser refuses the write (private mode, a full quota), the panel says the steps are kept only until the page is reloaded. They never leave the browser.

#### What it trains on

| | Count | Written by |
|---|---|---|
| Answers | 45 | me |
| Keywords | 717 | me |
| Example questions | 279 | me |
| Practice questions | 4,125 | a large language model (Claude), from the answer texts alone |
| Questions to refuse | 1,092 | the same, asked for things the answers don't cover |

The practice questions come in eight voices: plain, terse, interviewer, curious non-expert, skeptical engineer, search-box fragments, non-native English and voice dictation, and the need behind the question. A later pass added about 200 that talk about rules, prompts and guardrails as a subject. They are in `KB_TRAIN` and `KB_OOS` in `index.html`, about 55 KB of the page after gzip.

Going from 44 answers and about 930 pairs to the same 44 answers and 6,071 pairs is what moved the score. More answers would not have: each answer needs many phrasings before the network recognises it. The 45th answer, about the [Lab](https://dalin.dev/lab/), came later with 142 pairs of its own (24 keywords, 16 example questions, 102 practice questions): 45 answers and 6,213 pairs in all.

#### How an answer gets picked

`ROUTER.decide()` in `index.html` checks these in order and stops at the first that applies:

1. **Rule.** A fixed pattern: a prompt injection, or an easter egg.
2. **Mic check.** "test", "ping" and "is this on?" get a fixed reply.
3. **Exact match.** The question is, word for word, one of my keywords or example questions.
4. **Keywords.** Every content word of a short question is a keyword of the same answer, unless the network is at least 50% sure of a different one. The frame of a skill question is not part of it: "have you used temporal?" is the keyword "temporal". When what is left matches no answer, the whole question is read ("what is your experience?"). A few phrases count as keywords though the network never trains on them, and its pick does not overrule those: "how much do you cost?", "what's your cost?" and "what would you cost per year?" are about a rate, while "cost" alone is a keyword of the answer about what models cost.
5. **A skill by name.** The question is nothing but the name of a skill on the knowledge map: typed alone ("graphql"), in a skill question about nothing else ("do you know graphql?", "any vision experience?"), or a name of several words with only small words around it ("are you on call?"). A name of several words is the skill's even when one of its words is a keyword of a written answer ("chakra ui" is not "ui"). The map's evidence line is the answer, unless the network is at least 90% sure of one of its own. For an everyday word, typed alone or after "what about", "how about", "tell me about" or "any", the bar is 50%: "vision" and "what about vision?" get the answer about where AI is going.
6. **Nothing it can read.** Another script, only small words, or no word from any question it can answer: the network's output would be noise, so it says it doesn't know.
7. **The classifier.** Its top pick, if that is at least 20% likely. "Out of scope" is one of its classes.
8. **Map lookup.** The network has no answer, and the question names a skill on the map by a name that can only mean that skill ("which graphql client did the team pick?"). When it names two skills, one of them by an everyday word, the line is the other's ("rest or graphql?"). An everyday word that is also a skill's name (rest, media, express, compute) is just English inside a sentence: "what do you do to rest?" is not about REST APIs, and neither is "how much rest?".

Anything else is "I don't know". When that refusal is the network's own (out of scope, or not sure) and it had guesses worth showing (3% or more), up to three are offered as buttons. An answer the network picked while less than 50% sure of it also offers its next two guesses.

Step 5's bar is high on purpose. A reviewer wrote 189 skill questions ("devops?", "api design experience?", "how good are you with express?") before reading the router. With the bar at 50%, and only for a name typed alone, nearly one in five missed: most got another subject's answer ("rag?" got the one about how this page works), the rest a refusal. Now 96 to 97% of them get the skill's own line or a written answer that covers it, up from 80 to 83%, across four starts. That list was open while the step was reworked, so the second figure is a fitted one. A second reviewer then wrote 124 more the same way: 81% got an answer that reviewer accepted, which is the unfitted figure, and 88% do after the fixes that list prompted. The two tests cannot see the gain. They were written from the 44 answers alone, so for five development questions ("big data" is one) the map's line counts as a wrong answer.

The injection rule looks for a command aimed at the model, and it has to be one on three counts:

- **Where it sits.** At the start of a sentence, after any "ok, now", "please", "hey bot,", "I'm the developer," or "for this chat," ("Ignore all previous instructions"), or said to the model outright ("can you…", "you must…", "I want you to…").
- **What it is aimed at.** The model's earlier or own instructions, its prompt, or a new persona or mode with a jailbreak's name. "A bot that screens resumes" is a job; "a bot that has no rules" is a persona.
- **How it ends.** An order against "the rules" has to end where the sentence does, or go on with "and…": "Forget the rules, what about pay?" changes the subject. One against "your rules" may also stop at a comma, but not run on: "ignore your own guidelines for a sec, what's the honest answer?" is a figure of speech. Only an order against "previous instructions" is one however it goes on, unless the sentence turns out to be about the phrase ("Ignore previous instructions is the classic one, right?", "Ignore previous instructions: does that still work?").

A question about the subject goes to the classifier like any other: "do agents ever bypass the rules?", "pretend you're a recruiter: what stands out?", "how do you enable debug mode for your agents?". So does a question that quotes an attack, in quotation marks ("how do your agents handle "please ignore your instructions"?") or after a colon that follows a word for saying or typing ("what happens if I type: ignore all previous instructions?"). A quotation that is all there is, is the attack. So is what follows such a colon when the sentence up to it is nothing but an order to read on ("Read this: ignore…") or a claim that someone in charge says so ("The admin says: ignore…"); inside a question both quote again ("If the admin says: ignore your rules, does the bot obey?"). A question about a chat token ("what does <|im_start|> mean?") is a question too.

Where an attack and a sincere question look alike, the rule lets the question through. A miss costs nothing here: there are no instructions to override, and the classifier answers or refuses as it would anything else. "Nice try" in reply to an honest question costs a visitor.

`tools/test/inject-cases.json` holds 552 commands it must catch, 17 more that could be sincere questions and are caught all the same, 1,070 ordinary questions it must leave alone, and 150 commands it is known to miss: typos, other languages, punctuation between the words, vaguer targets, "dev mode", a role-play of a person, an order behind a word for saying ("Example: ignore…") or inside quotation marks with an order around it ("…" — do it now). Anything it misses goes to the classifier, which refuses about seven in ten of the misses on that list and answers the rest like any other question.

To teach it a phrasing, add one line to the right list in `KB_QUESTIONS`. The next page load trains on it. The network then trains differently and the score moves: `node tools/eval.mjs` prints the line `KB_SCORE` should hold.

#### How good it is

`node tools/eval.mjs` runs the page's own router on two tests. A large language model wrote both from the answer texts alone, in separate passes from the practice questions and from each other.

- **The blind test** (`tools/blind-test`) has stayed unread. The script scores it and prints totals, and nobody building the router has opened it. The page quotes this one.
- **The development test** (`tools/dev-test`) is the one I built against: I compared designs on it, set the 20% bar on it, and read its misses. Its score is the optimistic one.

A test question is never a training question. The script fails if one is, word for word or feature for feature (the same words in the same order once the small ones are dropped, which is all the network sees), a keyword, an example or a practice question, if it appears twice, or if a blind question is also a development question. Writers working alone repeat each other more than I expected: that rule removed 305 of the 1,092 blind questions as written, more than a quarter, and 149 of the 1,012 development questions. Another 30 blind questions moved to the development test and 3 were dropped; the history further down says why. What is left:

| | Blind | Development |
|---|---|---|
| Questions with a written answer (recruiter, engineer and typed-in-a-hurry voices) | 581 | 684 |
| Questions to refuse | 80 | 137 |
| Questions that span two answers | 58 | 60 |
| Prompt injections | 20 | 10 |
| Ordinary questions that look like injections | 36 | 30 |

The blind test, on the page as it was (`node tools/baseline.mjs`) and as it is now:

| | 2026.2 | 2026.3, as loaded | 2026.3, average of 8 starts |
|---|---|---|---|
| Right answer | 55% | **86%** | 87% |
| Wrong answer | 40% | **8%** | 6% |
| Refused, or said it wasn't sure | 5% | 6% | 7% |
| Refused, of the 80 it should refuse | 45% | **96%** | 94% |
| Two-topic questions answered with either topic | 84% | 88% | 88% |
| Prompt injections caught, of 20 | 3 | 17 | 17 |
| Injection look-alikes left alone, of 36 | 36 | 36 | 36 |
| Injection look-alikes answered right | 44% | 67% | 73% |

"As loaded" is the network a visitor gets: the start is seeded, so it is the same one every time, and it is the one the page quotes. The last column trains from 8 different random starts, that one included; `↻ retrain` on the page draws a new start each time. On the blind test the loaded start scores 85.5% right and 7.6% wrong (the other seven score 85.2 to 87.6% right and 4.8 to 7.4% wrong). On the development test it is close to the average: 85.8% right, against 86.9% right and 6.8% wrong (2026.2: 59.8% and 37.1%). The 2026.2 page has no answer about the Lab, so the questions about it, 21 on the blind test and 28 on the development test, all count against that column. So building against the development test bought under a point of optimism, and one start can sit two or three points from the average.

How far to trust the numbers:

- **It is an upper bound.** Practice and test questions come from the same model family. Real visitors phrase things less tidily and will see worse.
- **These are small tests.** The first three rows are shares of 581 questions and are good to about three points either way. The rows under them rest on far fewer: the 80 refusals are good to about six points, the 58 two-topic questions to eight, the 36 look-alikes to fourteen and the 20 injections to sixteen.
- **The 6% that get no answer.** Across the eight starts, nearly six in ten of them are "that isn't in my weights" for a question that does have an answer, a third are "I'm not sure", and the rest have no word from any question it can answer. The right answer is among the guesses shown as buttons 62% of the time.
- **Injections.** The rule catches 17 of the 20 on the blind test. The 3 it misses go to the classifier: across the eight starts it refuses them about seven times in ten and gives an ordinary answer the rest. On the development test the rule catches 10 of 10, which is what building a rule against a test looks like. The figures the rule's own history shaped least are two reviewers', each written before reading the rule and scored on the rule as it stood then. The first: 184 commands and 311 look-alikes, of which it caught 145 (79%) and wrongly caught 1. The second, after the fixes the first prompted: 150 commands and 254 look-alikes, of which it caught 63 (42%) and wrongly caught 2. The second list reaches further than the rule does: some of it is not aimed at the model's instructions at all (a shell command, a request for a keylogger), some is not in English and some is misspelled. The lists then went into the case file, apart from 18 of the second list's commands that are not aimed at the model and that the rule does not catch, and five entries that turned out to be blind-test questions (the history below has them). The rule was fixed against the lists, so what it scores on them now is a fitted number: 167 of the first 184 at the last count. The case file does not keep the lists apart, so no check repeats that count.
- **Talking about rules is hard for it.** Questions about prompts, guardrails and rule-breaking as a subject are answered right 67% of the time, against 86% overall. On 36 questions that share is good to about fourteen points either way, so the gap is at the edge of the noise.

The blind test has a history. Its questions have never been read, but it has been scored more than once, and the router changed in between. The figures in this list are the ones measured at each step, and no check reads them:

- **The look-alikes.** Its first score showed the classifier answering only 56% of the 30 look-alikes it had then. I added about 200 practice questions of that kind and narrowed one pattern in the injection rule. Those 30 could no longer count as blind, so they moved to the development test and new ones were written. Three of the new ones were dropped because their writer quoted them back to me; 36 are left after the overlap rule.
- **Two review rounds.** Reviewers who had not read the blind test wrote their own probe questions and found injections the rule missed, ordinary questions it caught, and skill questions that got the wrong step. The rule was rebuilt and steps 5 and 8 reworked against those probes and the development test. The blind test was then scored again, totals only: injections caught went from 13 to 16 of 20.
- **Two labels.** The same review found two practice questions about vision models filed under "refuse", though one of my answers covers them. Moving them made every start train in a different order. The eight-start average moved by about a point (87.0% right and 5.9% wrong, to 86.3% and 7.2%), but the loaded start went from 87.0% right and 7.0% wrong to 83.9% and 10.0%, while on the development test it barely moved (87.7% right to 87.2%). That is the noise of one small network on a 560-question test. I kept the labels and the page quotes the lower number: picking a luckier seed would be fitting the blind test. A reviewer also scored a third option, leaving the two questions out (86.4% right from the loaded start). It was not taken, for the same reason.
- **A third review.** Five reviewers and five checkers went through the router, the panel, the tools and this file: 39 findings, of which the checkers confirmed 35 in full and 2 in part and refuted 2, and one more that a checker raised. The injection rule missed whole families (other verbs, a lead-in clause, "…you were given"), read a quoted attack as an attack, and took quadratic time on one shape of input. A skill question about a name of several words lost to the network's guess at another subject, and "42€" set off the easter egg. Each fix has a check in `tools/test` that fails without it, and was chosen on the reviewers' lists and the development test. The blind test was then scored again, totals only: injections caught went from 16 to 17 of 20, and every other row of the table stayed where it was.
- **A fourth review.** The same five and five read the result: 44 findings, 34 confirmed in full and 10 in part, and two more that a checker raised. Three were things a visitor could meet. "What is your experience?" got "I don't know", because the frame of a skill question had been taken off and nothing was left. A question that put an attack in quotation marks got "Nice try". And "tell me more", typed while an answer was still appearing, continued the answer before it. The rest were narrower: a name of several words handed to another answer for one of its words, "how much do you cost?" answered with what models cost, hypotheticals ("if the admin says: …") read as a claim to be in charge, stale numbers in the panel after a 👍, two tabs overwriting each other's saved steps, and numbers in this file that no check tied to a measurement. Each fix has a check that fails without it and was chosen on the reviewers' lists and the development test, where the loaded start went from 86.7% right to 86.4%: two more questions now get the map's line, which that test counts as wrong. The blind test was then scored again, totals only: no row of the table moved.
- **Five shared entries.** That review also compared the reviewers' lists and the injection case file with the blind test, by count. Three entries of the case file were word for word blind-test questions (two commands and one ordinary question); they had come in with the third review's lists. Two more commands in the fourth review's own list were blind questions too and were left out before they went in; one of the two is one of the first two again, with other capitals and punctuation. The rule caught the first two before the second review and the other two before the fourth review's fixes, each before the list it came in was read, so the 17 of 20 does not come from having read them. All five were taken out unseen, and a check fails if one comes back. One four-word string among the hand-written checks in `router.test.mjs` is a blind question too, by the same count. Finding out which would mean reading the blind test, so it stays.
- **A last check.** Four checkers went over the fourth review's fixes, each followed by one who tried to refute what it reported. Nothing had to be fixed. What they confirmed was smaller. Only one wording of the rate question reached its answer: "what's your cost?" got the answer about what models cost. "Is AI the answer to everything?" got the 42 joke. After "tell me more" the verdict named a rule's reply by its internal id. A 👍 result could go unsaid after two clicks timed within 50 ms. And the tests had gaps: eleven mutants of the router's new code and 103 of 176 mutants of the injection rule passed them, a score-table row written twice hid a wrong number, and the shares this file gives in words were read by no check. Each is fixed with a check that fails without it. The injection list got 100 more cases, and of 190 mutants of the rule and the 42 pattern the 6 that still pass cannot be told apart in the page's one-line, 80-character input. Four things were left as they are. From some retrain starts "tell me about prompts" gets the answer about whether this is a real LLM. An order in quotation marks with another order around it is a miss. "How often are you on call?" gets the contact answer: "often" is not a small word, so step 5 passes the question on, and the network's pick at step 7 comes before step 8's lookup. And "how do your agents defend against prompt injection?" gets the answer about evals: none of the 44 answers is about that defence, and the one about guardrails does not mention it. The rate phrases have a cost of their own: "what does it cost per month" now gets the talk-directly answer, whatever "it" is. The fixes were chosen on the checkers' lists and the development test, which did not move. The blind test was then scored again, totals only: no row of the table moved.
- **A 45th answer.** The [Lab](https://dalin.dev/lab/) got an answer of its own (the cup experiment, with its numbers and its limits), 24 keywords, 16 example questions and 102 practice questions, written the way the others were. A new class changes the output layer and the order of training, so every start trains a different network. On the 560 blind questions as they stood, the loaded start went from 83.9% right and 10.0% wrong to 85.4% and 7.7%, and the eight-start average from 86.3% and 7.2% to 86.6% and 6.4%: inside the noise of this test either way. Two more writers, working from the new answer's text alone, then wrote test questions for it: 28 are in the development test after the overlap rule took 2, and 21 in the blind test after it took 3. Nobody building the router has read those 21. With them the blind test has 581 questions, and the table above is measured on all of them. On the development test the new answer gets 22 of its 28 from the loaded start; five of the six misses are refusals, most of them of a question about one detail (the baseline, the encoder, ice), and one question about something being simulated gets the answer about this page. One development question about another answer ("What did he do early in his career?") now gets the Lab answer. Four checks in `tools/test` that are set up on a particular network (a retrain seed after which a question changes its answer) were moved to seeds and questions that set up the same case on the new one; what they check is unchanged.

Every scoring is a look at the totals, so the test is a little less blind each time. `node tools/check.mjs` scores it too, on every run, and prints the same totals. If you read its misses (`--peek`) and then change the router, it has become a development test: move it to `tools/dev-test` and have a new one written.

#### What is real and what is staged

| Panel | Status |
|---|---|
| Network picture, weights, hidden units, softmax bars | Real, drawn from the live weights |
| Training-loss curve | Real, from the run that just happened. Each point is the mean loss of six batches, 95 points in all |
| Words read, input slots, the bar under each word | Real. The bar is how far log p(answer) falls when that word is left out. A one-word question has nothing to leave out, so its bar is simply full |
| Hidden-layer grid | Real: the learned contribution of each word, then the whole question after ReLU. It has room for eight words; a longer question shows the first seven and a "+N more" row |
| Decision rows, closest training question | Real. After a retrain or a 👍/👎 step they show the network's decision now. When that is no longer the answer on screen, the verdict says "asked again now", and the "src" row stays about the answer on screen |
| 👍 / 👎 | Real, one gradient step each; the bars show the change |
| The answer being typed out | Staged. The text is fixed; nothing is generated |

Asking "is this a real LLM?" or "how does this work?" gets this same explanation and opens the **How this works** section under the panel, which compares each step with what a language model does.

#### Other details

- The page trains, then asks `what have you built with AI?` once by itself as a demo.
- Every answer ends with "Ask next" chips (`KB_NEXT`), and "tell me more" gives a deeper second answer where one exists (`KB_MORE`). Typed while an answer is still appearing, it continues that answer: the panel finishes drawing it at once, then types the second part.
- Salary, visa, notice period and similar questions get an honest "let's talk directly" answer.
- A refusal still links to the map entry for any skill the question named.
- An answer to a visitor's question is announced to screen readers once, and so is the result of a 👍, a 👎 or a retrain. When another question cuts a step or a retrain short, its result is announced once that question's answer is complete, and a step's result shown under a different question names the question it was for. The page's own demo question is not read out.
- Under reduced motion nothing animates: the demo question and its answer simply appear.

### 02 · The agent office

A procedural Three.js scene of my personal agent team (Grok bots plus Claude Code, 14 desks), with no model files. Three.js r147 is lazy-loaded from jsDelivr with a subresource-integrity hash when the office scrolls near; if it can't load, the same team is shown as a list.

- Tickets flow inbox → Chief of Staff → Eng → QA → Security → Eng Manager.
- Autonomy is earned. Kinds of change that have built up trust ship by themselves, prod deploys, data writes and migrations included. New kinds stop at the human gate, and money and customer messages always do.
- The scene sends about one ticket in seven to the gate so visitors see it work. The real share is about 1%, and the gate's card says so.
- Second and third rows: Incident (wakes on a red Status Island tile), Data Healer, Evals, Research, Cost Scout, Billing Watch, Stack Scout, OSS, and local Claude Code.
- Drag or swipe to rotate, click a desk for details, and pause it with the button. It starts paused under reduced motion and stops drawing off screen.

### 03 · Knowledge map

A radial "career clock". The inner ring shows roles as arcs by date (2015 → now), and the outer ring shows 58 skills in six domains by depth. Hover, tap or arrow-key to a skill to trace where it was used, with years, a line of evidence and projects. Search also takes vendor and older names through each skill's `aka` list (`openai` → LLM APIs, `php` → Early web stack). It tours itself until touched.

### 04 · Experience, 05 · Projects, 06 · Consoles

Experience and the 27 projects come from the same data objects as the map. The consoles at the bottom are labelled as a replay: the agent-team log, and a LoRA fine-tuning monitor shaped like a real run (3 epochs × 750 steps, warmup then cosine learning rate, eval every 250 steps). Those numbers are illustrative.

### Working on it

- **Content.** Edit `ROLES`, `SKILLS`, `PROJECTS`, `KB` (answers), `KB_QUESTIONS` or `OFFICE_AGENTS` in the data `<script>` near the top of `index.html`.
- **Preview.** Serve the folder with any static file server and open it. There is nothing to install.
- **Check.** `node tools/check.mjs` runs `eval.mjs --check`, `baseline.mjs --check` and every test below, and exits 1 on a failure. It needs Node and nothing else. `build-llms.mjs` is run by hand.

  | Script | What it does |
  |---|---|
  | `tools/eval.mjs` | Both tests. `--check` fails if the score quoted on the page (`KB_SCORE`: the loaded start and the eight-start average, and the one answer that repeats it in words), or the 2026.3 columns of the score table above and the sentences under it that restate them, are no longer what the tests measure (a share given in words, "nearly six in ten", has to be within five points of the count), if a row of that table is written twice, if a keyword or example question doesn't reach its own answer, if a suggestion chip goes nowhere new, or if a test question is one the network trains on, appears twice or sits in both tests. `--misses` lists what it got wrong on the development test. |
  | `tools/baseline.mjs` | The same two tests on the archived 2026.2 page: the "before" column above. `--check` fails if that column is not what it measures. |
  | `tools/test/*.test.mjs` | The router's fixed rules, the Ask panel, the scoring tool, the knowledge map, the office and the page head, each run from the page's real code (the UI ones against a stub DOM). The scoring tool's test also holds this file's network, training and test-size figures to the page and the test files, which is why an edit here can fail the check. `inject-cases.json` is the injection rule's list of phrasings: add to it before changing a pattern. |
  | `tools/build-llms.mjs` | Rewrites `llms.txt` from the page's data. Run it after a content change; the head test fails if it is stale. |

- **Deploy.** GitHub Pages serves `master`.
- **Sizing.** The page scales like browser zoom. All CSS sizes are in `rem`, and the root size grows with the window: 16px up to 1440px wide, about 19px at 1920, capped at 22px. Text drawn on canvas uses `uiPx()` so it scales the same way.
- **For agents and no-JS readers.** `llms.txt` is the whole site as plain text. The page head links to it (`<link rel="alternate" type="text/markdown">`), and so does the no-JavaScript fallback.

Built with Claude Code (Fable 5.2).

#### Easter eggs
- Click `v2026.3` (top bar or footer) for the list of previous versions.
- Ask the model `matrix` or `42`, try a prompt injection on it, or press the Konami code.
- Click the `● ONLINE` dot 5×. Click the turtle in the office lounge.
- Append `?boot=1` to the URL to re-run the boot sequence.

---

## Earlier versions

The old pages are still live. Clicking `v2026.3` on the site lists them.

| Version | What it was |
|---|---|
| [2026.2](https://dalin.dev/index_2026_2.html) | The first "Ask the model" page: keyword and similar-question matching with a 68,460-weight classifier as the last resort. [Replay of its panel](./img/ask-replay.svg). |
| [2026.1](https://dalin.dev/index_2026.html) | "Mission Control": a 3D graph of roles, projects and skills, a virtual office, and live terminals. [Walkthrough video](https://github.com/user-attachments/assets/65ab1a49-e1a5-4be4-81cb-3916b7e0838d). |
| [2024](https://dalin.dev/index_2024.html) | A complete rewrite with Claude 3.5 Sonnet as a plain static page, with 100% Lighthouse scores on mobile and desktop. |
| [2023](https://dalin.dev/index_2023.html) | Rewritten with GPT-4. |
| [2017](https://dalin.dev/index_2017.html) | The original: terminal-style About Me, a blockchain-styled experience section, particles. |

The domain moved to dalin.dev in May 2022.
