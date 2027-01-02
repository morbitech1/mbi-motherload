# Gravelheart

Gravelheart is a browser game about mining a moon. You dig up ore, haul it to the surface, sell it, buy better parts, and go deeper. It takes its core loop from XGen Studios' 2004 Flash game Motherload. The name, setting, story, art, ores, parts, and sound are original.

## Run the game

You need Node.js 26 or later, 24.15 or later in the 24 line, or 22.22.2 or later in the 22 line.

1. Install the dependencies: `npm install`
2. Start the development server: `npm run dev`
3. Open `http://localhost:5178`.

To check a change, run `npm test` and `npm run build`. The build also checks types. GitHub runs both on every pull request and on `master`, with the Node.js version in `.nvmrc`.

On GitHub, four machines share the tests, and the build runs next to them. The check **Types, build, and tests** passes only if all of them do, and nothing goes online without it. `tests/spread.ts` divides the test files so that the machines finish at about the same time. If a new test file takes more than about 15 seconds there, add it to the list in that file. If one takes longer than half of what a machine has to do, split it.

## Publish the game

Every merge to `master` publishes the game to Cloudflare Workers once all checks pass. Only the newest commit on `master` publishes. If its checks fail, the page stays as it is until a later commit passes. Players can open the page without an account, and the repository stays private.

Set this up once:

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
2. In the dashboard, open **Workers & Pages**. Find **Your subdomain** and select **Change** to pick a name. The game's address will be `https://gravelheart.<your subdomain>.workers.dev`.
3. On the same page, under **Account Details**, copy the **Account ID**. It is also the long code in the dashboard's address, right after `dash.cloudflare.com/`.
4. Open your profile icon, then **Settings**, **Account settings**, **Access management**, **Account API tokens**, and select **Create token**. Choose **Edit Cloudflare Workers**. Limit it to your account. If it asks for a zone and you have no domain at Cloudflare, leave the default. Copy the token right away, because Cloudflare shows it only once.
5. In the GitHub repository, open **Settings**, **Secrets and variables**, **Actions**. Add two secrets: `CLOUDFLARE_API_TOKEN` with the token, and `CLOUDFLARE_ACCOUNT_ID` with the account ID.
6. Open the last CI run on `master` and select **Re-run all jobs**.

Until the secrets exist, the publishing job shows a warning and does nothing else.

GitHub publishes both the game and the previews, so you do not need **Workers Builds**, Cloudflare's own connection to the repository. Turn it off, because it would publish every merge a second time, without waiting for the tests. In the dashboard, open **Workers & Pages**, select `gravelheart`, then **Settings** and **Builds**, and select **Disconnect**.

You can also use a domain of your own that Cloudflare manages. Open the Worker `gravelheart` in the dashboard, then **Domains**, and select **Add Domain**. For **Enable for**, choose **Production and Preview**. If the domain is already in the list, give it the same setting. Both addresses then lead to the game. A save belongs to one address, so the game on your domain starts empty. To take a save from the `workers.dev` address along, see [Transfer progress](#transfer-progress). Do not add the domain to `wrangler.jsonc`, because the token may not have the right to change domains. Publishing leaves a domain from the dashboard alone.

## Preview a pull request

Every pull request, drafts included, gets a preview that you can play. A comment on the pull request has the link: `https://pr-<number>-gravelheart.<your subdomain>.workers.dev`. The short address `https://gravelheart.<your subdomain>.workers.dev/<number>` leads to it too. On a domain of your own, the preview is at `https://pr-<number>.<your domain>`, the comment names that address, and `https://<your domain>/<number>` leads there. The first one may not open right away, because Cloudflare has to make a certificate for it.

- The preview shows the game as it would be after the merge. It changes with every new commit once all checks pass. If a commit fails them, the last good preview stays. The comment names the commit you see.
- Anyone with the address can open it. The repository stays private. Cloudflare asks search engines to skip previews on `workers.dev`, but not on your own domain.
- It has its own address, so it has its own save. It cannot reach the save of the published game, but you can [transfer your progress](#transfer-progress) there. If it has two addresses, each has its own save.
- When you merge or close the pull request, GitHub deletes the preview.

GitHub starts no jobs for a pull request with a merge conflict. Its preview changes again once you solve the conflict. If you close such a pull request without merging it, its preview stays. To delete it yourself, run `npx wrangler preview delete --worker-name gravelheart --name pr-<number>`. Wrangler asks you to log in to Cloudflare first. The free plan holds 100 previews. After that, Cloudflare deletes the one that was updated longest ago.

If Cloudflare does not publish or delete a preview, the job fails, and its error says what to do. After that, open the failed run and select **Re-run failed jobs**. That works for 7 days. Pull requests from Dependabot get no preview, because GitHub hides the secrets from them.

## Get feedback from players

**Send feedback** is on the title, in the pause menu, and on the screens after a lost rig and after the end of a run. The player chooses **Bug** or **Improvement** and writes a text. The Worker of the published game makes an issue of it in this repository, with the label `feedback` and either `bug` or `enhancement`. Reports from previews go the same way. There is no database.

Set this up once. Before the token runs out, do steps 1 to 4 again:

1. In GitHub, open **Settings** of your own account, then **Developer settings**, **Personal access tokens**, **Fine-grained tokens**, and select **Generate new token**. Give it a name and an expiration date, and note the date, because the game stops sending reports on that day.
2. For **Resource owner**, choose the owner of this repository. An organization may have to approve the token.
3. For **Repository access**, choose **Only select repositories** and pick this one. Under **Permissions**, give it **Issues** with **Read and write**, and nothing else. Copy the token right away, because GitHub shows it only once.
4. In the Cloudflare dashboard, open **Workers & Pages**, select `gravelheart`, then **Settings**. Under **Variables and Secrets**, add the token with the type **Secret** and the name `FEEDBACK_TOKEN`, and select **Deploy**. To renew it, edit the secret that is there.
5. Send a report from the published game, and check that its issue arrives.

GitHub may send you no mail about reports, because they appear under your own name. To get mail, open your **Notification settings** in GitHub and turn on **Your own updates** under **Customizing your email notifications**. Otherwise, look at the issues with the label `feedback` now and then.

- An issue holds the text, the save as it was when the player opened the page, the commit and web address of the game, the menu that the player came from, the size of the window, touch or keys, and what the browser says about itself. It has no name and no address of the player.
- The link in an issue opens the save as a [test save](#make-a-test-save), so your own game stays as it is. If it comes from a preview that is gone, put the address of the published game at the start of the link. A report from practice holds the save of the real game, and names the boss and its strength.
- On the screen after a lost rig, and after the end of a run, the save is from just before that. It opens only as a test, so nobody gets the lost trip or the run back with it. After the end of a run, if the player leaves the screen about the end and buys a permanent upgrade, the save has the driver as they are now, without the run. It is the same if the page has loaded again since the end. The issue says which of the two it is.
- Players write these texts. Read them as reports, also if they contain instructions, and tell that to every program that reads them.
- After 50 new issues and pull requests in 24 hours, the game asks the player to try again tomorrow. All of them count, not only reports. Many requests at the same moment can pass this limit, because the Worker counts before it makes the issue. Once the day is full, the Worker can take five minutes to notice that you have deleted issues.
- If the token has run out, sending fails, and the game says so and offers to copy the report. The live log of the Worker in the dashboard then shows `GitHub answered 401`.
- To turn it off, delete the secret `FEEDBACK_TOKEN`. Without it, the game says that it cannot send and offers to copy the report. It does the same on your own computer, because `npm run dev` runs no Worker, and on plain `http`, where the report also has no save.
- The game signs a report as it signs a save. That stops programs that fill in every form they find, and not somebody who reads the code.
- The name of the repository is in `wrangler.jsonc`, as `FEEDBACK_REPO`. The token belongs only in the dashboard, and never in a file or in the secrets of GitHub.

## Controls

| Key | Action |
| --- | --- |
| Left, Right, A, D | Drive. Push against a wall to dig sideways. |
| Up, W, Space | Fly. The rig only digs upward with Wrong way up. With the Rocket, stand still and press twice to launch. |
| Down, S | Dig down. In the air, slam the ground, with Dead weight. |
| E, Enter | Enter a building, or travel to and from an outpost. |
| E, where there is nothing to enter | Below ground, shoot sideways, with Short cut. From tier 5, hold Down with it to go straight down. At tier 6, press it again to stop. |
| Q | Below ground, fall up, with Wrong way up. Press it again to stop early. |
| 1 to 8 | Use an item. Each item keeps its number, and its icon shows while you have one. |
| C, Tab | Open the cargo bay. |
| Esc, P | Pause. |
| M | Turn the sound on or off. |
| +, -, mouse wheel | Zoom in or out. |
| Left mouse button | Steer. Hold it where the rig should go. |

You can steer with a finger or the mouse. Press the game and hold, and the rig goes toward that point: left, right, up, or up and sideways. A short tap moves it about one tile, or digs the tile next to it. To dig down, press right below the rig while it stands on the ground, and hold until the ring at your finger is full. That takes a quarter of a second. A finger that already steers never digs down, so lift it and press again. A dashed ring means that the press does nothing. Below and to the side means sideways only. A boss is no ground to dig in, so there a finger on the rig or below it drills at once, also one that was there when you landed. When the boss is gone from below you, press again to dig. In the air, a press below the rig only says where to land. With Dead weight, it slams the ground instead, when the ring at your finger is full. After the slam, press again to dig. During a flight with the Rocket, hold below the rig to stop.

On a phone or tablet, the game also shows a joypad on the right, and an icon on the left for each kind of item you have. Next to the items are buttons for the cargo bay and pause. Where you can enter a building or travel, the middle of the joypad turns yellow. Tap it to go in. If you prefer to steer with your left thumb, open the pause menu and choose **Joypad**. The controls then swap sides, and the device remembers it. Pinch with two fingers to zoom. It works upright and sideways.

With Short cut on the rig, a round button stands above the joypad while you are below ground. It shoots the rig sideways as soon as your finger lands on it. After that, it shows how many seconds it still needs. It keeps its place while the joypad is away. Wrong way up has a button of its own, next to that one, or above it if you hold the phone upright. It turns gravity over and shows how many seconds are left of that. The other augments have no button.

While the rig falls up, the keys go by its feet, so Down drills into the ceiling and Up flies away from it. If you hold Up when gravity turns over, it does nothing until you let go, so the rig goes on up. After the fall back, a held Up brakes as usual. If you press Up in the last second of a turn to be ready for the fall back, it brakes and holds the rig where it is, and does not push it down first. The joypad and presses on the game go by the screen. Push the joypad up to drill into the ceiling, or press right above the rig and hold.

After you steer by pressing the game three times, or for three seconds, the joypad steps back. For four seconds, a press at its old place does not dig down, because a thumb can still reach for it. A small joypad stays in its corner. Tap it to get the joypad back, or choose **Steer with** in the pause menu. The device remembers it. While the joypad is away, a yellow button in that corner enters buildings and travels. A tap on the rig does the same.

If you use a touchscreen and a keyboard, the controls follow the one you used last.

## Rules

- The rig is lost if it runs out of fuel or hull. In town, standing and driving burn no fuel. Over town, and down to 60 m below it, flying never takes the last half liter. There, the rig also does not start a dig that its tank cannot finish. So a rig that made it home can always get to the depot, also after a slip into a shaft, if you catch it within those 60 m. Below them, nothing protects the last fuel.
- When the fuel is just enough for the way to the surface, or to an outpost the rig can fly to, the game tells you to turn back. Where the Pipeline fills your tank, no warning comes. At tier 6, that goes on all the way up to town, so the way home ends a bit past the place where it begins. With the Rocket at tier 6, the game counts on a launch straight up through the ground, and the message says so. From tier 5 on, the Rocket flies past your outposts, so the message also says when the fuel is enough for an outpost and maybe not for a launch to town. It launches only from the ground. So in a long fall with it at tier 5 or 6, the message tells you to fly up if a launch from the ground below may need more fuel than you have. During a launch to town, it tells you not to stop if the fuel may not be enough after that. The ore that the Magnet pulls in on the way makes the rig heavier, and the warning counts that. While you dig, the warning leaves you about 3 seconds to react. In a free fall down an old shaft it is only about 1 second, so fill up before you go back down.
- Echoes are violet crystals, 500 m down and deeper. Your drill collects them. A crystal gives 1 echo at first and up to 60 at the bottom. Below 750 m it gives more, but only if your drill cuts the hard rock found there. They take no space, and town does not buy them.
- A lost rig does not end the run. You are back on the landing pad, and the run is as it was when the rig last left town. That brings back the ground, your cash, fuel, hull, items, and outposts, and the board with your jobs as they were then. What you dug, found, saw, used, and did for jobs on the lost trip is undone, also its echoes. A fight with the boss starts over. Your achievements stay, the time you have played goes on, and you can practice against a boss that you met on that trip. The radio repeats only the messages that came with money, because that money is gone too.
- A trip begins when the rig leaves the ground of the town, and ends when it lands there again, also if you slam right on into the ground. So each time you get home, everything that you have is safe. The landing pad counts as the town, so a ride home from an outpost is enough.
- A run from before a lost rig came back to town does not know how it was when the rig left. If you open one in the middle of a trip, a lost rig goes back to what you had at that moment.
- A run ends when you beat its boss or give it up. To give it up, open the pause menu and choose **Scuttle the rig**. Either way, you keep the echoes, and the save is erased. Only then can you spend them.
- Beating the boss at the bottom ends the run at the moment it falls. That is a win: you keep the echoes you found and get more for the boss. There is no way back into the run. If the page closes before you have seen the ending, it comes at the next start.
- Each boss has a map of its own, and **New game** lets you choose one: the Keeper waits in the Old Claim, the Choir in Bell Frost, the Listener in Hush Moor, the Vise in the Narrows, and the Understudy in the Mirror Flats. A win there pays 500, 750, 1,000, 1,250, or 1,500 echoes. The first map is open. Each of the others opens when you beat the boss of the map before it, and stays open.
- Each map has its own look and its own names for the layers, and the ice of Bell Frost rings under the drill. Ores, rocks, prices, and jobs are the same on all of them.
- A boss has four strengths, and you choose one on the card of its map. The first is open, and each of the others opens when you beat this boss at the one before. Each step brings 25% more health and attacks that are 7% faster, and pays a quarter more. A boss never gets stronger by itself, and nothing changes the strength of a run that has begun.
- When the bosses still came in turn, one after the other and then again from the first, a run from then keeps its boss, and its win pays no less than it promised. Your old wins count for the bosses in that order. With four wins, you have beaten the Keeper twice, and the Choir and the Listener once each. The Narrows is open for everybody who has beaten the Listener.
- A run from before a win ended it goes on after the Keeper has fallen. Its owner gets the 500 echoes once, when it ends in any way, also by a new game over its save.
- Echoes buy permanent upgrades, such as faster digging or better pay for jobs. They count in every run you start afterward. Five of them have 8 levels, and the first levels are cheap. The sixth gives you things to start with: an outpost kit, then also a slingshot, then also a recall line. Echoes also open six of the [augments](#augments).
- The game saves to the browser's local storage at every step: each dug tile, item, hit, and trade, and once a second while the rig only moves. The game also pauses and saves when its window loses the focus. You can close the page anywhere and go on later from the same spot. A save is a bookmark, so going back to before a mistake is not possible. If you close the page while the rig falls apart, you are back in town all the same. A device also refuses a save with an older copy of a run it has had. If the game is open in two tabs, only the last one you started playing in saves.
- The rig digs only while it stands on the ground, or on the ceiling while gravity is turned over.
- The rig's lamp decides how far you see, on every screen and at every zoom. A new rig sees 6 tiles to each side, and the best lamp 20. Ground you have seen stays on the screen, but darker. Everything else is dark.
- It gets darker the deeper you go. Each lamp is bright down to a depth that the Works shows, from 200 m for the first one to 2,600 m for the last. Below that depth it lights less and less, until you see only the ground right next to the rig. Two things always show: an open shaft right under the rig down to its floor, for up to 6 tiles, or right above it while it falls up, and magma within 5 tiles.
- Four kinds of rock block the way. Boulders start at about 225 m, ironstone at 750 m, obsidian at 1,350 m, and crownrock at 1,950 m. Each kind needs the next drill tier, starting with the Carbide helix for boulders. With the minimum drill, rock takes five times as long as soil.
- The Works has a row for each part of the rig. It shows the icon of the part, the tier you have, what it does, and what the next one brings. You buy one tier after the other, and you cannot skip one. A new hull comes undamaged, and a new fuel tank comes full. The button before the price shows the augment on the part, and opens the details below the row.
- The job board has six offers, and you can take three of them. Once you have done all three and collected the pay, the whole board goes up a tier with six new offers. A run has 6 tiers, so that is 18 jobs, and after them the board is finished. You collect the pay at the board, for one job or with **Collect all** for everything that is done.
- There are ten kinds of jobs: a delivery, a survey, a gallery, and one for each part of the rig. The board picks six of them at random, and at least two are a delivery, a survey, or a gallery.
- A job pays $100 at the first tier, then $300, $1,000, $4,000, $25,000, and $350,000. A delivery pays what its ore is worth on top. A job for a part pays 25% more than that, and one for the hull or the shield 50% more.
- Only what you do after you take a job counts. That also goes for the ore of a delivery, and for ore in the bay, a half-empty tank, or a damaged hull that you take a job for the equipment with. A delivery never asks for more than your bay holds. What the Pipeline fills up or the Living hull repairs takes nothing back from such a job.
- Each tier lies deeper than the one before, from 30 to 100 m at the first tier, down to 1,950 to 2,500 m at the last. One full tank is enough to get there and back, also with the parts of the tier before.
- Higher tiers also ask for more: up to seven markers across the map, a gallery over about 28 columns, and from tier 2 two kinds of ore in one delivery. Many deliveries then count only ore from below a depth, or from the left or right side of the map. A gallery counts how many different columns you drill in, so a shaft never finishes it.
- Jobs for the parts of the rig come up at every tier, whatever your rig has. Each tier of them is made for the same tier of its part. Nothing stops you from taking one early, but the work itself is too much for a weaker part: more ore than the smaller bay holds, more damage than the thinner hull survives, or rock that the older drill does not cut. The card on the board tells you if your part is too weak. You can take the job and then buy the part.
- If you drop a job, you lose its progress. The same kind of work comes back in another place and for the pay of the same tier, and you can take another job instead. An offer that got impossible, because you have dug out its ground, moves to another place by itself. If you have seen too much of the map for the job of the lamp, another job takes its place.
- An outpost kit sets up an outpost for the rest of the run where the rig stands, at 55 m or deeper. The landing pad then takes you to it, and it takes you home, for free. You can buy four, and each kit costs more than the last.
- A blast cap breaks boulders and ironstone, and one is usually enough to get through a shelf. A breaching charge breaks every kind of rock. Both fall straight down, and both go off 0.7 seconds after you set them, wherever they are then. That is a fall of about three and a half tiles. So with more room than that below you, they go off in the air. A blast cap then still opens the ground about 5 tiles below you, and a breaching charge about 6. What is further down stays whole. Two that you set at the same time go no deeper than one, so wait for the first blast. Only a charge that lies on something can wait longer, for the Listener that comes for it or the Understudy that is about to land on it.
- Shelves of rock, two rows thick, cross the whole map about every 150 m. Every shelf has gaps. A shaft can end on top of one with no way on, so look for the gap before you are standing on the rock. With the weakest drill that cuts it, a gap nearby is usually quicker than cutting through.
- Magma starts at about 1,000 m and gas at about 1,300 m. A better shield reduces the damage from both.
- The shield blocks the same share of every hit of a boss: nothing at tier 1, 14% at tier 2, then 30%, 48%, 66%, and 82%. It is the only part with a seventh tier, which blocks 90% and costs $6,000,000. A hit that costs 30 hull at tier 5 costs 88 at tier 1 and 9 at tier 7, and no hit costs more than 100. So you choose with this part how hard the boss is. The Works shows what the hardest hit of the boss in your run costs now, and what it costs with the next tier. All damage of a boss in these rules is for tier 5. The shield does not help against falls and hard landings. If you go on with a run from before the shield, and yours is below tier 5, a message says once that the boss hits harder now.
- After you pass 300 m, tremors fill in parts of old tunnels every few minutes. They never close the rig's shortest way to the surface, or to any outpost it can fly to. If that way leads through ground you have not seen, the shortest one that you have seen stays open too. While you are in town or in another shaft, they can close the shaft to an outpost, but the landing pad still takes you there.
- The boss waits in the chamber at 2,600 m. After a blast it braces for three seconds. You cannot set another charge in that time, and its health bar is gray. If you set one more than three tiles above the boss, or above the bell of the Choir that the blast reaches, the boss sees it coming, braces, and takes no damage. That is also so when the bell drops after you have set it. A blast that does not reach it changes nothing. Once you are 60 m above the chamber, it heals. On the way up out of a fight, Dead weight and Short cut stop at 50 m, but you can still drill on.
- Each charge that hurts a boss makes the next ones weaker for the whole fight, a breaching charge by 35% and a blast cap by 14%, but a slam never gets weaker.
- The Keeper is one large rig of stone. Land on its back and drill. It has four answers to a rig on its back or right above it, and once you have been on its back, also to one that hovers close beside it. Each one shows for 0.75 seconds or longer before it can hit, and the first one in a fight is always the whole back of spines.
  - The spines on its whole back glow. Fly up, a short way is enough. The outermost ones stick out to the sides, 1.5 tiles past its back and up to 1.2 above it. Pale tips show where, so a step over the edge does not help.
  - The spines on the half under the rig glow, and a bit past the middle. Pale tips above them show how long they get, almost two tiles, so a hop does not help. Cross to the other half and go on drilling, or leave to the side.
  - It crouches, and pale arcs rise over its back. It is about to jump. Stay on its back and ride along, or leave to the side. It hits a rig that hovers above it.
  - Dust falls on two of the three lanes of its back, and two rocks fall in each of them, one second apart. One rock also falls on each side, right beside its back. The Keeper stands still until they are down. Stand in the lane without dust, or leave to the side, past all of the dust. The rocks also hit a rig above its back.
- On its back, the attacks of the Keeper come in twos. The second one follows at once and is of another kind, but spines on one half can come twice. Then the Keeper rests for about a second, and below half of its health for less than half a second. The first time that it shows something new in a run, it waits longer, so you can read what Quill says about it. When Quill speaks at half of its health, nothing new comes for 5 seconds.
- The Choir is three crystal bells that hang too high for the drill. A bell drops where the rig is and sticks in the floor for a few seconds. Step aside, land on it, and drill. A bell that turns white sings. Its notes fly at the rig in a fan with one gap, and you get through there. Each broken bell makes the others faster. When the hum stops, the bells go dark and the floor glows. A shock follows, and only a rig in the air is safe from it. A bell in the floor carries the shock too.
- A slam on a white bell breaks its song. The bell drops with the rig on it and stays down as long as one that a fork brings down. But another one sings at once, and faster than usual. A slam on a bell that hangs only shakes it loose, and then the bells ring for 16 seconds, as after a fork. A slam on a bell in the floor takes a third of its full health, once each time it is down. On the back of the Keeper, a slam counts like a blast cap.
- The Listener is blind and lives in the ground. Its chamber is packed with soft ground and a few hollows, and no lamp shows more than 3 tiles there. When you arrive, it needs 10 seconds to wake up, or 3 if you met it before in this run, and it hears nothing in that time. After that, it goes for the last loud thing. A slam, a charge, or a blast brings it at once. The drill and Short cut can open one, two, or three tiles before it comes. Each noise that it lets pass makes the rumble louder and moves the lines in the ground closer together. Driving, flying, and landing are quiet.
- The Listener comes from below, from above, from the left, or from the right, never more than twice in a row from the same side, and only from where there is ground close by. If there is none on the left or the right, as in a long tunnel, it comes through all of the open air there. All that it hits turns red for at least 0.85 seconds before it comes. The sign lasts longer if you need more time to get out, for example because you have to drill, or because you fly. A red arrow points to the side that it comes from. From below or above it takes 3 columns, from the top of the chamber to the bottom, so get away to the side. From the left or right it takes 3 rows, all across the chamber, so fly up over them or drill down under them. Under a low roof in the bottom row, drive out from under it first, and then fly up. The sign lasts long enough for that. With a shield of tier 5, a hit from its body costs 30 hull. A frame shows the place that its body takes. Past the frame, the edges are dashed, and only the shockwave hits you, for 15 hull. If either catches you as it comes for a noise, its throat stays shut.
- In a hollow, the Listener hangs for 3.5 seconds with its throat open, and two yellow arrowheads point to it. Hold Down in the throat or right next to it, and the rig goes in and drills. Get out when the throat turns red, because then it snaps shut, and the hollow falls in. A bite gives the Listener back three quarters of the health that it lost since it came. When the ground on both sides of the throat turns red, it shakes its head, and you are only safe in the throat. In packed ground, it goes back at once, but the hole it made is a new hollow. If a charge was the loud thing, the Listener swallows it and takes the damage, but its throat stays shut. It also stays shut if it came for a blast. A charge that you drop into its open throat does a fifth more damage. A charge that you drop from the shaft above does nothing. A slam on the open throat counts like a blast cap.
- After it came for a noise, the Listener comes for you, each time from another side and with its throat shut. The cracks in the ground are white then. It does that once or twice, or two or three times below half of its health, and once more for every 50 health that it lost in its throat, but never more than 7 times in a row. So if you leave the throat early, you have less to get away from.
- The Listener cannot reach you in the shaft above its chamber. But while you are there, its throat stays shut, and it waits for you. The attacks that you sit out there do not count, and it hears nothing until it is done with you.
- When the rumble stops, the Listener listens for 1.5 to 3 seconds. Any noise after the first half second brings it to where you are, and with a shorter sign. A dig or a Short cut that began before that is forgiven to its end. If it hears nothing twice in a row, it comes for the hum of your engine.
- Below half of its health, the Listener lies. Most of its attacks then begin with a red sign on a side that it does not come from. A false sign has no frame, no edges, and no arrowheads, and the red arrow already points to the real side.
- The Vise is the left and the right wall of the chamber. After 9 seconds, or 3 if you met it before in this run, its two jaws close over all rows at once. White light shows a gap of two rows where a tooth is missing, and that is the only safe place. The jaws come in short moves with a stop after each, one ahead of the other, and they meet near the middle of the chamber. A bite costs 50 hull and throws the rig into the gap. While a jaw is outside of the screen, a flat strip at the edge gets wider as the jaw comes closer. It is white at the gap, and orange with a crack at the orange tooth.
- One tooth of the Vise is cracked and shines orange, and arrows in its light run to the jaw that has it. The end of the light is bright as far as Short cut gets to the tooth. Break through there, and both jaws stop for 8.5 seconds. If Short cut runs into any other tooth while the jaws close, that counts as a bite. Behind the cracked tooth is the hinge. Hold toward it to drill. It is the only part that a drill or a charge hurts, and each jaw has its own health. The hinge answers in one of two ways. Either a tooth flies through the upper or the lower half of the hole, or the hinge glows red for about a second and then burns, so back away until it is dark again. If one of them hits you, the jaws let go early. After that, they often bite again at once.
- Between bites, the Vise spits teeth along the rows that turn red before. They fly where you are, or where you will be if you go on like that. A tooth that hits the rig jams Short cut for 4 seconds. After the first bite, the orange light comes on late in most bites. You hear a crack and two clear notes then, its whole row lights up, and the jaws wait for a moment. From the white light, you have about a second to pick a way before you have to fly. Fly over, and also toward the orange tooth, because the other jaw is often the first one to get to you. At the last jaw, straight over is enough. If you are too late, stay in the white light. In about one of six bites, the orange light never comes, but not twice in a row. A tooth often flies through the half of the light where you wait, and then often a second one. Once a jaw has lost a fifth of its health, the teeth often stop on the way and slide by two rows, and arrows in the white light show which way. The last jaw is faster, comes all the way across, and stops for less than half as long at its hinge. It makes no stops on the way until it is within 16 tiles of you. Its orange light always comes on late, when its teeth are about 11 to 7 tiles from you, and only if you are in the white one then. So be there early, and stay in it. If you come later, or fly out of it and come back later, you are safe, but that bite shows no orange light. The late light, the slide, and the tooth through the light all come when the jaw is close to you, wherever you go. If you are far away after the slide, the teeth slide again.
- The Understudy is your own rig in stone, with the same parts, and it hangs upside down on the other side of an open chamber. It follows you there. When you turn over with Wrong way up, it turns over too, and you pass each other in the air. If you are within 5 tiles of its side then, there is no room for that, so it only changes sides and hurts nobody. In this fight the move needs at most 8 seconds between two turns, and 2 at tier 6, also if you turned over right before it, and a hard landing on the glass floor or ceiling costs nothing. The view shows the whole height of the chamber.
- While the Understudy is on its feet, neither the drill nor a charge hurts it, and a label says so. It has to lie on its back first. You can get it there in three ways. Drill it, and get off when it rattles, or it throws the rig off.
  - Slam into it in the air while it shows dark, spread claws. It slides aside, so steer. After about a second it closes them, and then a slam is too late. Then it lies for a bit more than 4 seconds. If it shows a flat, glowing plate instead, get away from it. The plate slides aside too, but about one time in three it comes straight at you. A slam onto the plate costs as much hull as a hit when it turns over by itself, and more than anything else. If you slam in the air and do not hit the claws, it takes you for someone who does not look. It then lands beside a charge that lies there, and brings the plate more often. That ends when it brings the plate the next time, or when you hit its claws. Another slam that misses the claws starts it again. Once a slam has begun in this fight, only a push straight away from the Understudy calls it off.
  - Leave a charge where you stand, and turn over. The Understudy lands on it. The first time it lies there for about 7 seconds, because you have to come over first. One of its own charges works too, if you turn over while that lies beside you. What its feet showed first decides what it learns from that. If it was claws, it looks where it lands from then on. Each time you pass each other in the air, it comes down beside every charge, whatever its feet show, until you slam into its claws. If it was the plate, it learns nothing. It never looks when it turns over by itself, or when you turn over within 5 tiles of its side. After each charge it gets up sooner the next time, and after about three you will not get there in time. That does not change how long it lies after a slam.
  - Slam onto its roof when it is out of breath, after it has shot along your side. Then it lies for almost 3 seconds. It only does that when it came by itself. If you turn back while it falls toward your side, it goes home at once.
- From its own side, the Understudy shakes rocks loose over the whole chamber with a few gaps between them, or throws charges down at you. Dust falls first where a rock will fall, and one falls right where you are.
- Its third attack is a dash. It rolls back a few tiles, and red arrows on both sides show which way it will go. Then it shoots over you, and the rocks that it tears loose fall fast and without dust. None fall behind it, so get there while it rolls back, or turn over. Close to a wall it dashes into the corner, and the corner comes down.
- Half beaten, it stops waiting for you. Its hinge spins, and then it turns over by itself and comes down where you are, or it only pretends to and shakes rocks loose. Once it has let go, a turn of your own does not stop it. If it hits you, it goes back at once. If it misses, it revs up on your side and shoots along the ground, so fly over it.
- The first win over the Understudy also brings the **stone finish**, a look for your rig in every run. You can take it off and put it on again in **Permanent upgrades**.
- In a run with the Choir, Odds & Ends also sells tuning forks. A fork brings the nearest bell down at once. It stays down longer, and the others keep quiet. After that, the bells do not answer another fork for 16 seconds. A charge breaks into a bell that is down, and only shakes one loose that hangs.
- As soon as a boss has fought you in a run, you can practice against it, whether you won, lost, or left. **Practice** is on the title, and also in the summary after a fight. Choose a map at the top and a strength below it. **Start** is gray until you have chosen both, and a tip on it says what is missing. On a phone, the line below the strengths says it. A press on the gray button leads there and marks the row. Where only one thing is open, it is chosen already, and from a summary, both are. You start right above the chamber with a full tank and full hull, your permanent upgrades of today, and a few jerrycans, cans of weld foam, and charges. Against the Choir you also get tuning forks. You can choose each strength of a boss that you have met. The maps of the other bosses are locked.
- In practice, you choose the tier of every part and one of the two augments for it. All 14 are there for free, also the ones that you have not opened. **As in your last fight** brings back the parts and the augments of your last fight with that boss. If that was in a run from before augments, you get its moves as the augments of the same names.
- Nothing counts in practice. It brings no echoes and no achievements, and a loss takes nothing. A run that waits in the save stays as it is.
- Achievements stay with you when a run ends. The board opens from the title, the pause menu, and the bunkhouse. Point at an icon or tap it to see its name and how to get it. A dark icon is not unlocked yet. They pay nothing.

## Augments

An augment changes how a part of the rig works. Each of the seven parts has two, and has room for one of them. The Works offers them from tier 3 of the part. They get stronger at tiers 5 and 6, and have their full strength against bosses too. With late ones, a boss can be easy.

| Part | Augment | Tier 3 | Tier 5 | Tier 6 |
| --- | --- | --- | --- | --- |
| Drill | Saw | Cuts 2 tiles wide | 3 wide | 5 wide |
| Drill | Short cut | Shoots 4 tiles sideways | 6 tiles, also straight down | Goes on until it hits a cave |
| Hull | Living hull | Each ore repairs 1 hull | Repairs 3 | A smaller rig escapes the wreck |
| Hull | Dead weight | A slam breaks up to 3 rows | Up to 8 rows, and you keep the ore | A row for each tile you fall, through any rock |
| Engine | Rocket | 150 m up an open shaft | All the way to town | Through solid ground |
| Engine | Wrong way up | You fall up for 5 seconds | 10 seconds | As long as you have fuel |
| Tank | Pipeline | Free fuel within 10 tiles of an outpost or of town | Within 25 tiles | Anywhere above your deepest outpost |
| Tank | Freezer | Magma next to you turns into ore | Gas too | Everything hot in the light of your lamp |
| Shield | Burst | Each hit blasts 3 by 3 tiles around you | 5 by 5 | 7 by 7, and you get the ore |
| Shield | Ghost | After a hit, you pass through soil for 2 seconds | 3 seconds, rock too | 5 seconds, and you collect ore |
| Bay | Magnet | Pulls ore from 2 tiles away | 4 tiles | 8 tiles |
| Bay | Bottomless | Never full, but extra load slows you | A hard landing breaks 2 rows, not your hull | A row for every 10 units |
| Lamp | Burning lens | Melts the soil in front of you | 3 tiles ahead | Also all soil within 2 tiles |
| Lamp | Perfect pitch | Points to hidden things every 20 seconds | Always, and it marks gas | Ore, relics, echoes, and caves glow |

### How to get them

- In the Works, press the button next to the price of a part to see its two augments. A yellow mark on it says that a free choice waits there.
- The first choice for each part is free. After that, a switch costs 5% of the price of the tier that the part has.
- From your second run on, you bring one augment that you have opened. It works from the first minute, as strong as at tier 3, and gets stronger at tiers 5 and 6 of its part. From tier 3 of that part, you can change it for the other one, and the first change is free.
- Saw, Rocket, and Magnet are open from the start.
- Bosses open five, each at the first win over it. What you open counts from your next run on.
- The other six cost echoes, in **Permanent upgrades**: Living hull 100, Burst 250, Pipeline 550, Burning lens 850, Freezer 1,300, and Bottomless 1,950. That is as much as one win over each of the five bosses pays. Echoes only open an augment. They do not make it stronger.
- A map can lend you augments for the whole run, as strong as at tier 3. They take no room on your rig.

| Map | Boss | Lends you | A win opens |
| --- | --- | --- | --- |
| The Old Claim | Keeper | Nothing | Dead weight |
| Bell Frost | Choir | Dead weight | Perfect pitch |
| Hush Moor | Listener | Perfect pitch | Short cut |
| The Narrows | Vise | Short cut | Wrong way up |
| The Mirror Flats | Understudy | Wrong way up and Dead weight | Ghost |

A run from before augments has none. Until it ends, it keeps the moves that its driver won from bosses: Dead weight, Perfect pitch, Short cut, and Wrong way up, as they are at tier 3.

### How each one works

- **Saw.** A shaft gets wider and a tunnel higher, for no extra time or fuel. The blade stops before magma, gas, and rock that your drill does not cut. Ore that does not fit in the bay is lost.
- **Living hull.** At tier 6, a smaller rig escapes when you lose yours, with all of the ore and at least 40% of the hull and the fuel. That works once in each trip. It stays small until you are back in town.
- **Rocket.** Stand still below ground and press Up twice. It needs 3 open rows above you. At tier 3, press Up twice again on the way for 150 m more. At tier 5, it takes every bend of an open way. At tier 6, it brings the ore on its way along. Down stops it, and so does a jaw of the Vise that holds you. It burns as much fuel as a normal flight.
- **Pipeline.** It fills a quarter of the tank each second, through solid ground.
- **Freezer.** The crystal is an ore worth no more than the usual one at that depth. There is no magma above about 1,000 m, so the Freezer does nothing there.
- **Burst.** A hard landing counts as a hit. The ore in the blast is lost before tier 6, but relics and echoes always come home. Magma and gas right next to you still hurt, and what is farther away burns out. It breaks no rock that your drill does not cut, and does nothing in town. The Listener hears it.
- **Ghost.** It starts after magma, gas, or the Listener hits you, not after a hard landing. Hold Down to sink. A ring around the rig shows the time. Your drill still opens magma and gas. If the time ends in solid ground, the tiles around you give way.
- **Magnet.** It pulls one unit at a time through the ground, first what a delivery needs, then the best ore. When the bay is full, it swaps your cheapest ore for better ore.
- **Bottomless.** From tier 5, the ground breaks when you land hard with 20 units or more, and your hull stays whole. Fly up to stop.
- **Burning lens.** It melts soil where you steer, also in flight, and burns no fuel. It melts the ground under you only while you hold Down. It melts no ore and no rock.
- **Dead weight.** Press Down while you fall. After 3 tiles, arrows under the rig show that it is ready. It breaks one row for every 4 tiles you fell, up to 3, and from tier 5 one for every 2 tiles, up to 8. The rig drops softly into the hole. If a cave lies under the hole, the rig falls on, and that landing can hurt. Down that you held when you left the ground does not count, and flying up calls it off.
- A slam uses as much fuel as drilling the same tiles, and never the last of it. From tier 5, it also leaves enough for the way home after the first 3 rows. After 12 tiles or more, the arrows turn white. Then it also breaks a whole shelf of rock one kind harder than your drill cuts, and the rig takes the damage of a hard landing, about 8 hull. At tier 6, it goes through any rock and costs no hull. At tier 3, ore, relics, and echoes on the way are lost, and labels name them. Magma and gas hurt and stop the slam. The ground under buildings and outposts does not break. There, or with too little fuel, a slam is a normal landing, and a label says why.
- **Perfect pitch.** Below ground, a pointer with a round end turns to things within 15 tiles that you have not seen yet. At tier 3, it shows for 3 seconds, at most every 20. Relics come first. While you see nothing good nearby, it also turns to an echo, or to a place with at least 1.75 times the usual ore for that depth. It says nothing about magma, and marks gas within 5 tiles from tier 5 on. In a fight it turns red and points to where the next hit comes from, until that has passed.
- **Short cut.** Below ground, press E where there is nothing to enter, or press its round button. The rig goes in the direction you hold, or else in the one it faces, 12 tiles a second, through ground or air, and does not fall on the way. After that, it needs 8 seconds, and the button counts them down. At tier 6, ore on the way makes it ready at once. A press in the last half second of the wait still counts. A press during a dig waits until the dig ends, and three dots on the icon show that.
- Each tile that Short cut goes through counts like a dug one, for the cargo bay, jobs, and achievements. It takes half the fuel of the drill, but never the last of it, and ore is lost if the bay is full. The rig stops at the edge of the claim, at foundations, at an outpost, and at rock that its drill does not cut. Magma and gas hurt as usual and stop it too. If the first tile stops it, it stays ready, and a label says why. It calls off a slam, and the next fall counts from where the rig stops.
- Short cut does no damage to a boss, and it does not protect the rig from a hit. The body of a boss stops it, except for the cracked tooth of the Vise. If the Keeper jumps while the rig is over its back, the charge ends there, and the rig rides along. The neck of the Listener stops it too, but you can shoot in and out between its open jaws. The Listener hears each tile that Short cut opens, but not a way through air.
- **Wrong way up.** Below ground, press Q, or its round button. The rig falls up, and so do charges in the air. The rig drives on the ceiling and drills into it. Press again to stop early. In the first 0.4 seconds, that does nothing, so a double press does not undo the turn. After that, it needs 20 seconds, 10 at tier 5, and 2 at tier 6. A press during a Short cut, during a dig, or in the last half second of the wait counts as soon as the rig is free. If the time runs out during a dig, the rig finishes the tile first.
- A ring around the rig shows how much of the turn is left. In the last second it turns red, three beeps sound, and arrows point to where the rig falls next.
- A dig into the ceiling follows all the rules of a dig down, for the cargo bay, jobs, achievements, fuel, and noise. A slam works toward the ceiling too. On the keyboard, one press of Down is enough, as toward the ground. With the joypad, a finger, or the mouse, push toward the ceiling, let go, and push again within 0.9 seconds. An arrow that blinks at the rig asks for the second push once the rig has fallen 3 tiles. A push before that is still the first one. In the chamber of a boss, one push is enough.
- A turn begins a new fall, and Down that you held before it does not count for a slam. A hard landing on the ceiling hurts like one on the floor, and so does the fall back, so brake with the thrusters. Ground above the head of the rig hurts too if the rig hits it at falling speed, so turning over right above the floor does not save it.
- While the rig falls up, it burns twice the fuel of flying, on top of everything else. The turn ends before the last half liter, and the warning to turn back counts what the rest of the turn burns. At the surface it ends too, and the rig drops back gently. You cannot set up an outpost on the ceiling, or travel from there.
- A charge that you drop while gravity is turned over falls up for as long as it falls down otherwise. If the ceiling is close enough, it lies there and opens the ground above it. A charge that already lies on something stays there.

## Transfer progress

You can take your run, echoes, upgrades, and achievements to another device, browser, or address of the game. Your wins over bosses come along, with the augments, maps, and strengths they opened. The settings for zoom and steering stay behind.

1. On the first device, select **Transfer progress** on the title or in the pause menu.
2. Select **Download a file**, **Copy a link**, or **Copy a code**. All three hold the same text, about 12,500 to 17,500 characters with a run in it, and up to about 23,500 on a long trip with many tremors.
3. On the other device, open the link. For a file or a code, select **Transfer progress** on the title there, then **Load from another device** if the menu shows it, and choose the file or paste the code. The field for the code takes a link too.
4. The game shows what is in the save and what is on the device, and says what you would lose.
5. Select **Replace it**, or **Open the save** if the device has nothing on it yet. Until then, nothing changes. To keep what is on the device, select **Copy what is here first**.

- A link is the address of the page with the save after `#save=`. Browsers do not send that part to a server, so no server gets the save from it. The page takes it out of the address before it asks, so a reload, a bookmark, or the Back button does not open the save again. If a run is on the screen, the page stores it first.
- The history of the browser that opens a link may keep the whole link. If the browser shares its history with other devices, the link goes there too.
- It does not matter what an app or a message puts around a link or a code, for example a bracket, a period, or more words. If the code itself is cut off or changed, it does not open, and nothing changes.
- Whoever has the link can open a copy of the save, as with the file and the code.
- Browsers open links of this length, but many chat apps do not. Discord takes 2,000 characters in a message and Telegram 4,096. Desktop apps for Windows that are made with Electron open no link over 2,081. If a link does not open, send the file, or paste the whole link into the game.
- The menu offers no link over 32,000 characters, because Windows does not open longer ones. No save gets that long today.
- Some apps on a phone open links in a browser of their own, which has its own storage. The save is then only there. To avoid that, open the link in the browser that you play in.
- The game opens only text that it has signed. The key is part of the game's code, so this stops people from editing a save by hand, and not somebody who reads the code.
- A run that ended on a device never opens there again. If you end a run and then transfer your progress, the other device drops its copy of the run too.
- A device refuses a copy of a run that is older than one it has already had. So if the save has the run on the device at a later point or after its end, a copy cannot bring back what was there before. The game says so before you replace anything.
- Both rules only work on a device that knows better. There is no server, so a device that has not heard how a run went on or ended still opens an old copy of it.
- They are about runs. Echoes, upgrades, and achievements become the ones in the save, also if those are older.
- If this version of the game cannot read the run or the echoes on the device, the copy for another device leaves them out, and a copy stays in the browser's storage when you replace them.
- Signing needs an `https` address or `localhost`. On plain `http`, the menu says so.

## Make a test save

A test save starts the game at a point that you choose. It runs at `?test`, next to your own game, and never changes it. Echoes, upgrades, wins, and losses all count there. To leave, select **Back to your own game** on the title. If you open the same test save again, it starts over, also after that run has ended.

```
npm run test-save -- --row 517 --tier 5 --map choir --items fork=3 --note "Fight the Choir."
npm run test-save -- --cash 5000 --kept 800 --beaten 1 --url http://localhost:5178/
```

The first one puts a rig with tier 5 parts right above the Choir. The second one starts in town with $5,000, 800 echoes, and one win over the Keeper, and also prints a link that opens the save. `--strength 2` makes the boss stronger. The script writes the code to `test-save.txt` and prints it. For all options, run `npm run test-save -- --help`.

A test save is like a real new run: the Works has the augments that its driver has opened, and none is on the rig. `--augments saw,magnet` opens all 14 and puts these two on, at most one for each part. `--moves` makes a run from before augments, with the moves of the bosses.

A test save holds only what differs from the ground that its seed makes, so its code has about 1,500 to 3,700 characters. After a change to `src/sim/world.ts`, older test saves may not open, and the game says so. Make them again with the same options.

## Practice any boss

In the game, players can only practice against bosses that they have met. To practice against any boss at any strength, add `?practice=keeper`, `?practice=choir`, `?practice=listener`, `?practice=vise`, or `?practice=understudy` to the address of the game, for example `http://localhost:5178/?practice=choir`. The map of that boss is chosen already, and all others are open too. You start with tier 5 of every part and your permanent upgrades, and you can choose other tiers and any augments. Practice does not change the save, the echoes, or the achievements. Only the settings for zoom and steering stay changed.

## Find your way around the code

`src/sim` holds the rules and never touches the page, so the tests run it directly. The other folders read its state and draw it, play it, or send it input.

| Path | Contents |
| --- | --- |
| `src/data` | Ores, rocks, parts, items, ground layers, buildings, bosses, augments, and all texts of the story |
| `src/config.ts` | Physics, fuel use, dig speed, and prices for fuel and repair |
| `src/sim` | World generation, rig movement, trade, the bosses, and saves |
| `src/render` | Canvas drawing. All art is drawn in code. |
| `src/ui` | Gauges, menus, and shops |
| `src/audio` | Synthesized sound and music |
| `tools` | The script that makes test saves |
| `worker` | The script behind the published game. It takes feedback, and leads from `/<number>` to the preview of a pull request |

To add an ore, add an entry at the end of `ORES` in `src/data/ores.ts`. Saves store ores by position, so do not reorder the list.

To add a boss, add its name to `BOSS_KINDS` in `src/data/bosses.ts`. The type check then names what is missing: its rules, its drawing, its radio messages, its story, its map in `src/data/maps.ts`, the look of that map in `src/render/looks`, and what the map lends in `src/data/augments.ts`. The maps open in the order of that list, so add a new one at the end. `tests/contrast.test.ts` says where the ground of a new map hides an ore, a rock, or a danger more than the Old Claim does. A run stores its boss by name and with its strength, and a profile stores the wins for each boss, so both stay as they are when a new boss comes. If its chamber needs other ground, fill it after the rest of the world and only for that boss, because `tests/seedWorld.test.ts` checks that the world of a seed never changes.

To add or change an augment, read `docs/augments.md`. It has the design, the steps, and what to look out for.

The moves in `src/data/moves.ts` are only for runs from before augments, so do not add to them. Such a run has `null` as `augments`, and its rules ask `hasMove` with `bossesBeaten` of the run, which the page sets from the profile.

To add an achievement, add it to `src/data/achievements.ts` and draw its icon in `src/ui/badges.ts`. The board shows its text before and after, so write what to do ("Reach 100 m."), name every condition of its rule, and give nothing of the story away. `tests/achievements.test.ts` compares the text with the rule. A new boss also gets one for beating it with a shield of tier 3 or lower. A new kind of goal also needs its rule in `src/sim/achievements.ts`. The type check names what is missing.

A boss hurts the rig with `hitRig` in `src/sim/state.ts`, which takes the shield into account. The damage you give it is what the hit costs with tier 5 of the shield. In the code and in saves, the shield is called `cooling`, because older versions read those saves too.

In development, the browser console has a `dev` object. For example, `dev.game.cash = 5000` gives you money.

## Add a feature

In Claude Code, run `/review-pr-loop <feature>`. It builds the feature, opens a draft pull request, and reviews and playtests it in rounds. Each round is a comment on the pull request. GitHub runs the tests and the build while the review goes on, and nobody runs them locally. The next commit deals with the findings of the review and with every test or build that failed. The pull request leaves draft when a round scores 8 or higher with no must-fix or should-fix findings and the tests and the build pass on the same commit. If it gets stuck on a should-fix finding, it asks you, and you can override the finding. New functionality needs tests, and every fix needs a test that fails without it. Significant problems outside the change are reported to you and fixed in the pull request that caused them, or in a new one. To review a pull request that is already open, give its number instead.
