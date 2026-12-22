# Bot lab

Plays bot-vs-bot matches on every core and shows the results live, so bot changes can be measured before they ship.

From the `server` folder run `npm.cmd run bot-lab`, then open http://localhost:5199. Press Ctrl+C in the terminal to quit.

- **Compare** pits two sides against each other. Each side has a difficulty and can change any weight from `src/game/bots/botWeights.ts`. Side A takes seats 1, 3, … and every board is replayed with the seats swapped, so board and dice luck cancel out.
- **Tune** nudges each chosen weight up and then down against the current best and keeps a change only when it clearly wins. **Save to botWeights.ts** writes the tuned numbers into the source file. Restart the lab to use them as the new defaults.
- **Evolve** keeps a population of weight sets. Each starts as the champion (the default weights) with many weights pushed at random at once. Members play the champion, the best quarter survive, and the rest are replaced by their children: mixes of two survivors, or of a survivor and the champion, pushed again. This finds combinations that changing one weight at a time misses. Every few generations the best member plays the champion on fresh boards, and it becomes the new champion only if it clearly wins there. Pushes shrink as the search goes on. **Save to botWeights.ts** writes the champion into the source file.
- **Cheats** gives every bot a random cheat from its own draft, in every chosen mode, and shows how often each cheat wins against a fair share. 1.00× is balanced. Filter by player count to see where a cheat is too strong.
- **Stop as soon as the result is clear** ends a comparison once one side is ahead by three standard errors, or once any difference is under one point of win share.

The headline is side A's share of wins against side B. 50% is even, and the ± range covers about 95% of outcomes. Leave the seed blank for fresh boards each run, or set one to replay the same boards.

The lab only runs on this computer and never touches real matches. Real matches always use the default weights.
