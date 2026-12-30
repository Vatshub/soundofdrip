// =====================================================================================
// DRIP AVATAR - THE BUBBLE, version 4   (file: avatar-bubble.js)
// =====================================================================================
// What this is: the "Talk to my AI avatar" bubble for soundofdrip.com.
// Version 4 is CALL FIRST: the bubble opens with a big Call button, and typing is the backup.
// One conversation is either a call or a typed chat, never both.
//
// This file has two parts:
//   PART 1 - THE ENGINE: everything the bubble decides and remembers. It never touches the
//            page directly, so it can be tested with fakes (tests/dry_run_bubble.mjs).
//   PART 2 - THE LOOK: the capsule on the page, drawn from what the engine says.
// To use it, a page needs one line:  <script src="/avatar-bubble.js" defer></script>
//
// The three screens:
//   home   the welcome line, the Call button, "or type instead"
//   call   a voice call is starting or live (Hang up button, what was said, the clock)
//   chat   a typed chat (typing box, the clock)
// The WhatsApp and Email buttons are on every screen, always.
//
// The journey of one press of CALL:
//   1. Is the ElevenLabs kit there?                 (if not: stop, nothing was asked)
//   2. May this page use the microphone?            (if not: stop, no call was used)
//   3. Knock on the brain's start-call door: "may this visitor call?"
//        refused -> show the fixed line the brain sent, stop
//        allowed -> the brain sends an entry ticket, a chat code and the seconds allowed
//   4. Is the brain's answer in the right shape?    (if not: stop)
//   5. Open the call at ElevenLabs with the ticket.
//   6. Count the seconds down. At zero the bubble ends the call itself and says goodbye.
//
// The journey of one TYPED message:
//   1. Knock on the brain's bubble door with the chat's code, the browser's code and the text.
//   2. allowed -> show the answer, and set the clock by the seconds the brain says are left
//      refused -> show the fixed line the brain sent (line 1, 2 or 3 also ends the chat)
//
// Golden rule ("fail closed"): if anything is odd, no call is opened, and the visitor always
// sees a polite line - never a blank bubble. The brain decides every limit; the bubble only
// shows what the brain said. The entry ticket is never shown and never written anywhere.
//
// Everything lives inside ONE name, SodAvatar, so nothing here can clash with the site's own scripts.
//
// HOW A PAGE'S OWN BUTTON OPENS THE BUBBLE (for the site's "Talk to my AI avatar" buttons):
//   give the link or button the attribute  data-sod-avatar-open , for example
//     <a href="https://wa.me/919667753855" data-sod-avatar-open>Talk to my AI avatar</a>
//   A click on it opens the bubble on its home screen. Nothing is called and no conversation is used
//   until the visitor presses CALL ME or types. If this file did not load, the link simply goes to
//   its own address (here WhatsApp), so the button never does nothing.
//   A page's script can do the same with  SodAvatar.open() . That is all a page can do: the
//   bubble's engine (call, send, hang up) stays out of reach.
// =====================================================================================
const SodAvatar = (() => {
  'use strict';

  // SETTINGS - every value that might need changing lives here.
  const CONFIG = {
    // The brain (the Supabase Edge Function). Typed messages go to this address;
    // the start-call door is this address + "/start-call".
    brain: 'https://uamglvcvrrgawblkwmgx.supabase.co/functions/v1/avatar-brain',

    // The names under which this browser keeps its own code and (for testers) a tester code.
    visitorKey: 'sod_visitor_id',
    testerKey: 'sod_tester_code',
    lastGoodbyeKey: 'av-last-goodbye',

    // What a real chat code for a call looks like: voice-<20 letters>-<20 letters>.
    chatCodeShape: /^voice-[0-9a-f]{20}-[0-9a-f]{20}$/,

    // The approved greeting. It must match, word for word, SETTINGS.openingGreeting in the brain.
    // A typed chat opens with it. (On a call the avatar SPEAKS it, so it is not shown first.)
    greeting: "Welcome! I'm Drip's AI avatar, here to talk music, films, events and AI. What's your name?",
    // The home screen shows the same greeting without its question, because there is no typing box yet.
    homeLine: "Welcome! I'm Drip's AI avatar, here to talk music, films, events and AI.",

    // Longest message a visitor can send (the brain also cuts at 1,000), and the longest answer shown.
    maxChars: 1000,
    answerMaxChars: 2000,

    // The clock. The brain says how many seconds a conversation has (180 today). The bubble never
    // trusts a number above this, and turns the clock red when this many seconds are left.
    mostSecondsBelievable: 600,
    warnSeconds: 60,

    // How long the bubble waits for the brain before it gives up and shows the "broken" line.
    startCallTimeoutMs: 20000,
    chatTimeoutMs: 45000,

    // The goodbye when the time runs out: four lines, all approved by Drip on 23 Dec 2026.
    // (The first is fixed line 3, word for word.) One is picked at random, never the same twice in a row.
    endLines: [
      "Glad we spoke. Thanks for the chat, our time is up. Message me on WhatsApp, +91 96677 53855, and I'll pick it up personally within a day.",
      "That's our time for now, and I enjoyed this. Message me on WhatsApp, +91 96677 53855, and I'll carry on personally within a day.",
      "Thanks for dropping by, the clock has run out on us. Message me on WhatsApp, +91 96677 53855, and I'll get back to you personally within a day.",
      "This call has reached its time limit, so let's continue on WhatsApp. Message me on +91 96677 53855 and I'll reply personally within a day.",
    ],

    // THE SPOKEN GOODBYE (calls only). When this many seconds are left on a call, the bubble asks the
    // avatar to SAY the goodbye, so the caller hears it before the call ends. (Found on the iPhone test,
    // 29 Dec: the goodbye was only written on the screen, because hanging up cuts the voice.)
    goodbyeLeadSeconds: 12,
    // The note the bubble hands to the avatar: "[[time-is-up 2]]" means "say goodbye number 2".
    // The brain's voice door knows this note and answers with that goodbye, with no AI call.
    // It must match SETTINGS.goodbyeNote in the brain.
    goodbyeNote: '[[time-is-up N]]',

    // HANG UP AFTER "BYE" (calls only). Found on the first real call from the live site, 30 Dec: the caller
    // said "Bye", the avatar said goodbye too, and then the line stayed open.
    // Now, when the caller's message ENDS with a goodbye, the bubble lets the avatar answer it and then
    // ends the call. "Before I say bye, one more question" does not end with it, so the call goes on.
    // (The first rule allowed only a few known words around the bye. It missed a real "Nothing. Bye.")
    byeQuietSeconds: 2,          // the call ends after this much quiet once the avatar's goodbye was said
    byeLongestWaitSeconds: 6,    // in a noisy room: end it this long after the goodbye at the latest (ElevenLabs asks "are you there?" at about 7)
    byeNoAnswerSeconds: 10,      // the avatar never answered the "bye": end the call anyway
    byeVoiceStep: 0.12,          // the microphone is this much louder than its quietest moment = the caller may be talking again
    byeLongestWords: 30,         // a longer message is never treated as a goodbye
    // Clear goodbyes. One of these must close the message.
    byePhrases: ['bye', 'byebye', 'goodbye', 'good bye', 'alvida', 'khuda hafiz',
      'बाय', 'बायबाय', 'गुडबाय', 'गुड बाय', 'अलविदा', 'खुदा हाफिज',
      'see you later', 'see you soon', 'see you tomorrow', 'phir milte hain', 'phir milenge', 'फिर मिलते हैं', 'फिर मिलेंगे'],
    // Someone who uses one of these words is talking ABOUT a goodbye ("how do you say bye", "my song is called Goodbye").
    byeTalkedAbout: ('say says said saying word words mean means meaning called named name title titled song track before never dont don '
      + 'bol bolo bola bole bolna bolne bolte bolta boli kehna kehne kehte kaho kaha matlab gaana gana naam '
      + 'बोल बोलो बोला बोले बोलना बोलने बोलते बोलता कहना कहने कहते कहो कहा मतलब गाना नाम').split(' '),
    // Small words that may still follow the bye ("bye, thank you so much"). Any other word after it = the caller goes on.
    byeSmallWords: ('ok okay okey alright all right fine cool great nice good well so then now thanks thank you thankyou very much for your the time help a have day night evening '
      + 'take care talk later soon it was talking to with drip sir bro bhai yaar ji haan yes no nahi chalo chaliye theek thik hai h accha acha achha shukriya dhanyavaad dhanyavad bahut aapka aap ka namaste tata '
      + 'ओके ठीक है अच्छा चलो चलिए थैंक यू थैंक्यू थैंक्स धन्यवाद शुक्रिया बहुत आपका जी भाई यार हाँ हां नहीं नमस्ते टाटा ड्रिप').split(' '),

    // THE "I CAN'T HEAR YOU" NET (calls only). On 26 Dec a phone's microphone was dead for a whole call
    // and nobody was told: the avatar spoke, heard nothing, and the meter ran. So from the moment a call
    // is live the bubble watches the microphone's level. If there has been NO sound at all (the level
    // is flat at zero) for cantHearAfterSeconds, it tells the caller. If there is still nothing at
    // giveUpAfterSeconds, it hangs up and opens the typing screen. The first sound switches the net
    // off for the rest of the call, so a caller who is simply quiet or listening is never bothered.
    micAliveLevel: 0.001,        // a level above this counts as sound (a dead microphone reads exactly 0)
    cantHearAfterSeconds: 10,
    giveUpAfterSeconds: 25,

    // What the visitor sees when the brain cannot be reached at all, or answers something unreadable.
    // It is fixed line 4, word for word (approved by Drip on 23 Dec 2026).
    brokenLine: "I can't answer that properly right now, and I don't want to give you half an answer. Message me on WhatsApp, +91 96677 53855, and I'll reply personally within a day.",

    // When an answer holds this sentence, the four big tap buttons are shown under it.
    quickTrigger: 'What can I help you with today',

    // The short status texts. They are labels on the bubble, not words the avatar says.
    status: {
      gettingReady: 'Getting ready...',
      askingMic: 'Asking for your microphone...',
      connecting: 'Connecting...',
      live: 'On the call. Speak now.',
      noKit: 'The call could not start in this browser. You can type instead.',
      noMic: 'Your microphone is blocked. Allow it and press Call again, or type instead.',
      hungUp: 'You ended the call.',
      callEnded: 'The call ended.',
      timeUp: 'Time is up.',
      cantHear: "I can't hear you. Check your microphone, or type instead.",   // words approved by Drip, 29 Dec
      typingAfterSilence: "I couldn't hear you, so let's type instead.",
      cantHearEnded: "I couldn't hear you, so I ended the call.",
    },
  };

  // ===================================================================================
  // PART 1 - THE ENGINE
  // Everything it needs from the outside world is handed in as "deps": the network, the
  // ElevenLabs kit, the microphone, the browser's small store, the screen and the clock.
  // On the real page these are the real things; in the dry run they are fakes, so mistakes
  // can be planted on purpose.
  // ===================================================================================
  function createBubble(deps) {
    const { fetchFn, getKit, askForMic, store, ui, clock, randomHex } = deps;

    // ---- What the bubble remembers while the page is open ----
    const state = {
      screen: 'home',       // 'home' | 'call' | 'chat'
      phase: 'idle',        // 'idle' (nothing running) | 'starting' (a call is connecting) | 'live' (a call or chat is running)
      messages: [{ who: 'me', text: CONFIG.homeLine }],   // what is shown: { who: 'me' | 'you', text, quick? }
      status: '',           // the short status label
      mode: '',             // on a call: is the avatar 'listening' or 'speaking'?
      busy: false,          // a typed message is waiting for its answer
      endsAt: 0,            // the moment the time runs out (0 = the clock is not running)
      totalSeconds: 0,      // the seconds the brain allowed, for drawing the timer ring
      blockedCall: false,   // the brain refused a CALL for today (line 1 or 2)
      blockedChat: false,   // the brain refused a TYPED CHAT for today (line 1 or 2)
    };
    let serial = 0;           // goes up each time a conversation starts or ends, so a late answer from an old one is thrown away
    let conversation = null;  // the open ElevenLabs call, while there is one
    let micEngine = null;     // the "sound engine" of the open call's microphone (see KEEP THE MICROPHONE AWAKE)
    let micWaking = false;    // true while a wake-up call to that engine has not been answered yet
    let micNet = null;        // on a live call that has heard no sound yet: { since, warned } (see THE "I CAN'T HEAR YOU" NET); null = not watching
    let goodbye = null;       // on a call, once the goodbye was chosen: { pick, asked, speaking } (see THE SPOKEN GOODBYE)
    let bye = null;           // the caller said bye: { since, spoke, doneAt, quietSince, floor } (see HANG UP AFTER "BYE"); null = no
    let stopClock = null;     // stops the countdown
    let ticket = '';          // the entry ticket; kept only so it can be scrubbed out of any text
    let sessionId = '';       // the code of the typed chat in progress ('' = none yet)

    // ---- This browser's own code. Made once, then kept, so the brain can count conversations per day. ----
    function readVisitorId() {
      let id = '';
      try { id = String(store.get(CONFIG.visitorKey) || ''); } catch (_) { /* storage is blocked */ }
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) {
        id = 'v-' + randomHex(20);
        try { store.set(CONFIG.visitorKey, id); } catch (_) { /* keep it for this visit only */ }
      }
      return id;
    }
    const myVisitorId = readVisitorId();

    // ---- A tester's code, if this browser has one (it comes from a link like soundofdrip.com/?tester=CODE). ----
    // The brain decides whether the code is real; a wrong or expired one is simply ignored there.
    function testerCode() {
      let code = '';
      try { code = String((deps.testerCode ? deps.testerCode() : store.get(CONFIG.testerKey)) || ''); } catch (_) { /* none */ }
      return code.trim().slice(0, 40);
    }

    // What every knock on the brain carries: the browser's code and, for testers, their code.
    function whoIAm() {
      const tester = testerCode();
      return tester ? { visitorId: myVisitorId, testerCode: tester } : { visitorId: myVisitorId };
    }

    // ---- Small helpers ----

    // Remove the entry ticket (or anything that looks like one) from a text before it is shown.
    function clean(text, longest) {
      let safe = String(text == null ? '' : text);
      if (ticket) safe = safe.split(ticket).join('');
      return safe.replace(/wss?:\/\/\S+/g, '').trim().slice(0, longest || CONFIG.answerMaxChars);
    }

    // The brain's "output" as safe text, or '' when there is none.
    function outputOf(reply) {
      return reply && typeof reply.output === 'string' ? clean(reply.output) : '';
    }

    function say(who, text, extra) {
      state.messages.push(Object.assign({ who, text }, extra || {}));
    }

    function secondsLeft() {
      if (!state.endsAt) return null;
      return Math.max(0, Math.ceil((state.endsAt - clock.now()) / 1000));
    }

    // Tell the screen what to show. The screen gets a COPY, so it can never change the engine's memory.
    function snapshot() {
      const left = secondsLeft();
      return {
        screen: state.screen,
        phase: state.phase,
        messages: state.messages.map((m) => Object.assign({}, m)),
        status: state.status,
        mode: state.mode,
        busy: state.busy,
        secondsLeft: left,
        totalSeconds: state.totalSeconds,
        lastMinute: left !== null && left <= CONFIG.warnSeconds,
        // Which buttons work right now:
        canCall: state.screen === 'home' && !state.blockedCall,
        canType: state.screen === 'home' && !state.blockedChat,
        canHangUp: state.screen === 'call',
        // The "I can't hear you" warning is showing, and typing is still open: offer "type instead" on the call screen.
        cantHear: state.screen === 'call' && Boolean(micNet && micNet.warned),
        canSwitchToTyping: state.screen === 'call' && Boolean(micNet && micNet.warned) && !state.blockedChat,
        canSend: state.screen === 'chat' && !state.busy,
        canGoBack: state.screen === 'chat' && state.phase === 'idle' && !state.busy,
        // True when the brain has said no to both ways: only WhatsApp and Email are left for today.
        doneForToday: state.blockedCall && state.blockedChat,
      };
    }
    function draw() { try { ui.draw(snapshot()); } catch (_) { /* a drawing problem must never break a call */ } }

    // Knock on one of the brain's doors and read its answer.
    // Returns the answer, or null when the brain could not be reached, was too slow, or sent something unreadable.
    async function ask(address, body, timeoutMs) {
      let cancelTimer = null;
      const tooSlow = new Promise((resolve) => { cancelTimer = clock.after(() => resolve(null), timeoutMs); });
      const knock = (async () => {
        try {
          const response = await fetchFn(address, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          });
          const data = await response.json();
          return data && typeof data === 'object' ? data : null;
        } catch (_) { return null; }
      })();
      const reply = await Promise.race([knock, tooSlow]);
      if (cancelTimer) cancelTimer();
      return reply;
    }

    // ---- The clock ----
    function startClock(endsAt, seconds) {
      if (stopClock) stopClock();
      state.endsAt = endsAt;
      state.totalSeconds = seconds;
      const tick = () => {
        if (state.endsAt && clock.now() >= state.endsAt && state.phase !== 'idle') return timeIsUp();
        askForTheGoodbye();                       // on a call: a few seconds before the end, the avatar is asked to say goodbye
        wakeTheMicIfAsleep();                     // on a call: asked again on every tick, in case a wake-up did not hold
        watchForADeadMic();                       // on a call: has any sound come from the microphone yet?
        if (endAfterBye()) return;                // on a call: the caller said bye and the avatar has answered it
        draw();
      };
      stopClock = clock.every(tick, 250);
    }

    // Choose the goodbye: one of the approved lines at random, never the same line as last time.
    function pickGoodbye() {
      let last = -1;
      try { const kept = store.get(CONFIG.lastGoodbyeKey); last = kept === null || kept === undefined || kept === '' ? -1 : Number(kept); } catch (_) { /* store not available */ }
      let pick = Math.floor(deps.random() * CONFIG.endLines.length);
      if (!(pick >= 0 && pick < CONFIG.endLines.length)) pick = 0;
      if (pick === last) pick = (pick + 1) % CONFIG.endLines.length;
      try { store.set(CONFIG.lastGoodbyeKey, String(pick)); } catch (_) { /* store not available */ }
      return pick;
    }

    // Time is up: say goodbye once, then end the conversation.
    // On a call the goodbye may already be on the screen (see THE SPOKEN GOODBYE); then it is not shown again.
    function timeIsUp() {
      const pick = goodbye ? goodbye.pick : pickGoodbye();
      const alreadyShown = Boolean(goodbye && goodbye.asked);
      return backHome(CONFIG.status.timeUp, alreadyShown ? '' : CONFIG.endLines[pick]);
    }

    // ---- THE SPOKEN GOODBYE (calls only) ----
    // The bubble has no voice of its own: only ElevenLabs can speak, and hanging up cuts it off.
    // So a few seconds BEFORE the end the bubble hands the avatar a short note. ElevenLabs passes the
    // note to the brain like something the caller said; the brain answers with the approved goodbye
    // of that number, and ElevenLabs speaks it. The same goodbye is put on the screen at that moment,
    // so the caller hears and reads the same words.
    // Then: when the avatar has finished saying it, the bubble hangs up. If the avatar never says it
    // (the brain is down, or the kit cannot pass notes), the bubble still hangs up at 0 seconds, as before.
    function askForTheGoodbye() {
      if (goodbye || bye || !conversation || state.screen !== 'call' || state.phase !== 'live') return;
      const left = secondsLeft();
      if (left === null || left > CONFIG.goodbyeLeadSeconds) return;
      goodbye = { pick: pickGoodbye(), asked: false, speaking: false };   // chosen once: this is never done twice for one call
      if (typeof conversation.sendUserMessage !== 'function') return;     // this kit cannot pass notes: the goodbye stays silent, as before
      try { conversation.sendUserMessage(CONFIG.goodbyeNote.replace('N', String(goodbye.pick))); } catch (_) { return; }
      goodbye.asked = true;
      say('me', CONFIG.endLines[goodbye.pick]);    // on the screen now, WITH the number; the voice says it without
    }
    // The avatar started or stopped speaking after the goodbye was asked for.
    // "Started, then stopped" means the goodbye has been said: the call can end now.
    // (If the avatar was in the middle of an answer when the note arrived, that answer stopping does not count.)
    function goodbyeHeardMode(mode) {
      if (!goodbye || !goodbye.asked) return;
      if (mode === 'speaking') { goodbye.speaking = true; return; }
      if (goodbye.speaking) timeIsUp();
    }

    // ---- HANG UP AFTER "BYE" (calls only; see the SETTINGS for the story) ----
    // Does this message end with a goodbye? The words BEFORE the bye may be anything ("Nothing. Bye."),
    // unless they ask a question or talk about saying bye. AFTER it only small words may come.
    function endsWithBye(text) {
      if (/[?？]/.test(text)) return false;                       // a question wants an answer, not a hang-up
      const words = String(text).normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
      if (!words.length || words.length > CONFIG.byeLongestWords) return false;
      if (words.some((word) => CONFIG.byeTalkedAbout.includes(word))) return false;
      const line = ' ' + words.join(' ') + ' ';
      let end = -1;                                               // where the last goodbye in the message stops
      for (const phrase of CONFIG.byePhrases) {
        const piece = ' ' + phrase.normalize('NFC') + ' ';
        const at = line.lastIndexOf(piece);
        if (at >= 0) end = Math.max(end, at + piece.length);
      }
      return end >= 0 && line.slice(end).split(' ').filter(Boolean).every((word) => CONFIG.byeSmallWords.includes(word));
    }
    // The caller said something. A goodbye starts the ending; any other words call it off.
    function byeOrNot(text) {
      if (goodbye || !/[\p{L}\p{N}]/u.test(text)) return;          // the time is ending the call already, or "..." (no words at all)
      if (!endsWithBye(text)) { bye = null; return; }
      if (!bye) bye = { since: clock.now(), spoke: false, doneAt: 0, quietSince: 0, floor: Infinity };
    }
    // The avatar started or stopped speaking after the "bye". "Started, then stopped" = its goodbye was said.
    function byeHeardMode(mode) {
      if (!bye) return;
      if (mode === 'speaking') { bye.spoke = true; bye.doneAt = 0; return; }
      if (bye.spoke) { bye.doneAt = clock.now(); bye.quietSince = bye.doneAt; }
    }
    // Asked on every tick of the clock. Answers true when it ended the call.
    function endAfterBye() {
      if (!bye || !conversation || state.screen !== 'call' || state.phase !== 'live') return false;
      const now = clock.now();
      let level = NaN;
      try { level = Number(conversation.getInputVolume()); } catch (_) { level = NaN; }     // this kit cannot tell: only the 2 seconds count
      if (level < bye.floor) bye.floor = level;
      if (level > bye.floor + CONFIG.byeVoiceStep) bye.quietSince = now;                    // maybe the caller talks again: wait for the words
      const seconds = (moment) => (now - moment) / 1000;
      const finished = bye.doneAt
        ? seconds(bye.quietSince) >= CONFIG.byeQuietSeconds || seconds(bye.doneAt) >= CONFIG.byeLongestWaitSeconds
        : state.mode !== 'speaking' && seconds(bye.since) >= CONFIG.byeNoAnswerSeconds;
      if (finished) backHome(CONFIG.status.callEnded);
      return finished;
    }

    // ---- KEEP THE MICROPHONE AWAKE (found on an Android phone, 26 Dec) ----
    // On that phone, Chrome put the microphone's "sound engine" to sleep ("suspended") about a second
    // after a call started. The ElevenLabs kit wakes its LOUDSPEAKER engine by itself, but not this one,
    // so the avatar spoke and never heard the caller: no sound left the phone at all.
    // The cure: while a call is live, wake that engine whenever it is asleep.
    // This reaches into the kit's own parts (session.input.context). That is safe only because the kit's
    // version is pinned by its fingerprint. If the part is not there, nothing happens and the call goes on as before.
    function watchTheMic(session) {
      let engine = null;
      try { engine = session.input.context; } catch (_) { engine = null; }
      if (!engine || typeof engine.resume !== 'function') return;
      micEngine = engine;
      micWaking = false;
      // The engine says so itself when it falls asleep. Only the engine of the call that is open NOW is ever woken.
      try { engine.addEventListener('statechange', () => { if (micEngine === engine) wakeTheMicIfAsleep(); }); } catch (_) { /* the tick below still checks */ }
      wakeTheMicIfAsleep();
    }
    function wakeTheMicIfAsleep() {
      const engine = micEngine;
      if (!engine || state.phase !== 'live' || micWaking || engine.state !== 'suspended') return;
      micWaking = true;                           // one wake-up call at a time
      const answered = () => { if (micEngine === engine) micWaking = false; };
      try { Promise.resolve(engine.resume()).then(answered, answered); } catch (_) { answered(); }
    }

    // ---- THE "I CAN'T HEAR YOU" NET (calls only; see the SETTINGS for the story) ----
    // Read the microphone's level from the kit on every tick of the clock.
    //   sound                -> the microphone works: switch the net off for this call
    //   exactly no sound     -> count the seconds; warn at 10, give up at 25
    //   no clear reading     -> (this kit cannot tell) start counting afresh, so there is never a false alarm
    function watchForADeadMic() {
      const net = micNet;
      if (!net || !conversation || state.screen !== 'call' || state.phase !== 'live') return;
      let level = NaN;
      try { const read = typeof conversation.getInputVolume === 'function' ? conversation.getInputVolume() : NaN; level = typeof read === 'number' ? read : NaN; } catch (_) { level = NaN; }
      if (level > CONFIG.micAliveLevel) return theCallerIsHeard();
      if (!(level <= CONFIG.micAliveLevel)) { net.since = clock.now(); return; }
      const silentFor = (clock.now() - net.since) / 1000;
      if (silentFor >= CONFIG.giveUpAfterSeconds) {
        // Still nothing: stop the call, so the meter stops. Typing opens if it is still allowed today.
        if (snapshot().canSwitchToTyping) switchToTyping(); else backHome(CONFIG.status.cantHearEnded);
        return;
      }
      if (silentFor >= CONFIG.cantHearAfterSeconds && !net.warned) { net.warned = true; state.status = CONFIG.status.cantHear; }
    }
    // Sound came from the microphone, or ElevenLabs passed on words the caller said: the net is not needed any more.
    function theCallerIsHeard() {
      if (!micNet) return;
      const wasWarning = micNet.warned;
      micNet = null;
      if (wasWarning && state.screen === 'call' && state.phase === 'live') state.status = CONFIG.status.live;   // take the warning back
    }
    // Leave the call and open the typing screen. Used by the "type instead" link under the warning,
    // and by the net itself when it gives up. Typing is a NEW conversation; the brain decides whether it is allowed.
    async function switchToTyping() {
      if (!snapshot().canSwitchToTyping) return;
      const ending = backHome(CONFIG.status.callEnded);
      const mine = serial;
      await ending;
      if (serial !== mine || !snapshot().canType) return;   // something else was started meanwhile
      typeInstead();
      state.status = CONFIG.status.typingAfterSilence;
      draw();
    }

    // END WHATEVER IS RUNNING and go back to the home screen.
    // "statusText" is the short label; "lineToShow" is a line the avatar "says" (a fixed line or a goodbye).
    // What was said stays on the screen, so the visitor can still read it.
    async function backHome(statusText, lineToShow) {
      serial++;                                   // anything still on its way from the old conversation is now ignored
      if (stopClock) { stopClock(); stopClock = null; }
      micEngine = null;                           // the call is over: its microphone engine is left alone from now on
      micWaking = false;
      goodbye = null;                             // the next call chooses its own goodbye
      bye = null;                                 // the next caller has not said bye yet
      micNet = null;                              // the call is over: nobody is listened for
      state.screen = 'home';
      state.phase = 'idle';
      state.busy = false;
      state.mode = '';
      state.endsAt = 0;
      state.status = statusText || '';
      sessionId = '';                             // the next typed chat gets a new code
      if (lineToShow) say('me', lineToShow);
      if (state.messages.length === 0) say('me', CONFIG.homeLine);
      draw();
      const open = conversation;
      conversation = null;                        // set to "none" first, so the call can never be ended twice
      if (open) { try { await open.endSession(); } catch (_) { /* it was already closed */ } }
    }

    // The brain refused. Remember which way is closed for today, so the bubble stops offering it.
    //   line 1 = "we've already spoken today": both ways are closed.
    //   line 2 = "fully booked": only the way that was just tried is closed (the other may still be free).
    //   line 3 = "time is up" and line 4 = "something is broken": nothing is closed.
    function rememberRefusal(line, way) {
      if (line === 1) { state.blockedCall = true; state.blockedChat = true; }
      if (line === 2 && way === 'call') state.blockedCall = true;
      if (line === 2 && way === 'chat') state.blockedChat = true;
    }
    const realLine = (line) => (line === 1 || line === 2 || line === 3 || line === 4 ? line : 0);

    // =================================================================================
    // ONE PRESS OF CALL
    // =================================================================================
    async function call() {
      if (!snapshot().canCall) return;             // not on the home screen, or calls are closed for today
      const mine = ++serial;
      const stillMine = () => serial === mine && state.phase === 'starting';
      ticket = '';
      state.screen = 'call';
      state.phase = 'starting';
      state.messages = [];                         // a new conversation starts with a clean screen
      state.status = CONFIG.status.gettingReady;
      state.mode = '';
      state.endsAt = 0;
      draw();

      // ---- Step 1. The ElevenLabs kit. ----
      let Conversation = null;
      try { Conversation = await getKit(); } catch (_) { Conversation = null; }
      if (!stillMine()) return;
      if (!Conversation || typeof Conversation.startSession !== 'function') return backHome(CONFIG.status.noKit);

      // ---- Step 2. The microphone, BEFORE the knock, so a "no" here costs nothing. ----
      state.status = CONFIG.status.askingMic; draw();
      let micAllowed = false;
      try { micAllowed = (await askForMic()) === true; } catch (_) { micAllowed = false; }
      if (!stillMine()) return;
      if (!micAllowed) return backHome(CONFIG.status.noMic);

      // ---- Step 3. Knock on the start-call door. ----
      state.status = CONFIG.status.connecting; draw();
      const askedAt = clock.now();                 // the brain's clock starts when it says yes, so ours counts from the knock
      const reply = await ask(CONFIG.brain + '/start-call', whoIAm(), CONFIG.startCallTimeoutMs);
      if (!stillMine()) return;                    // the visitor hung up or left while we waited: open nothing
      if (!reply) return backHome('', CONFIG.brokenLine);

      // Only a clear "allowed: true" lets the call go on. Anything else is a refusal.
      if (reply.allowed !== true) {
        const line = realLine(reply.line);
        const said = outputOf(reply);
        if (!line || !said) return backHome('', CONFIG.brokenLine);   // a refusal we cannot read: treat it as broken
        rememberRefusal(line, 'call');
        return backHome('', said);
      }

      // ---- Step 4. Is the answer in the right shape? ----
      const chatCode = String(reply.chat_code || '');
      const seconds = Number(reply.seconds_left);
      const ticketLooksRight = typeof reply.signed_url === 'string' && reply.signed_url.startsWith('wss://');
      if (!ticketLooksRight || !CONFIG.chatCodeShape.test(chatCode) || !(seconds > 0) || seconds > CONFIG.mostSecondsBelievable) {
        return backHome('', CONFIG.brokenLine);
      }
      ticket = reply.signed_url;
      startClock(askedAt + seconds * 1000, seconds);

      // ---- Step 5. Open the call at ElevenLabs. ----
      let opened = null;
      try {
        opened = await Conversation.startSession({
          signedUrl: ticket,              // the entry ticket: this agent is private
          connectionType: 'websocket',    // a signed URL is a websocket ticket
          // These two travel to ElevenLabs, which shows them to the brain's voice door as
          // the request headers x-chat-code and x-visitor-id.
          dynamicVariables: { chat_code: chatCode, visitor_id: myVisitorId },
          onDisconnect: () => {
            if (serial !== mine) return;            // an old call closing must not end a new one
            if (state.phase === 'starting' || state.phase === 'live') backHome(CONFIG.status.callEnded);
          },
          onMessage: (said) => {
            if (serial !== mine) return;
            const text = clean(said && said.message);
            if (!text) return;
            // Once the goodbye was asked for, it is already on the screen: the note itself and the
            // spoken copy of the goodbye (which has no phone number) are not shown as well.
            if ((goodbye && goodbye.asked) || text.indexOf('[[time-is-up') !== -1) return;
            const fromCaller = said && (said.role === 'user' || said.source === 'user');
            if (fromCaller) theCallerIsHeard();     // ElevenLabs heard words: the microphone works
            if (fromCaller) byeOrNot(text);         // a goodbye and nothing else? Then the call ends after the avatar's answer
            say(fromCaller ? 'you' : 'me', text);
            draw();
          },
          onModeChange: (now) => {
            if (serial !== mine || state.phase === 'idle') return;
            state.mode = now && now.mode === 'speaking' ? 'speaking' : 'listening';
            draw();
            byeHeardMode(state.mode);               // after the caller's bye was answered, the clock ends the call
            goodbyeHeardMode(state.mode);           // after the goodbye was said, this ends the call
          },
        });
      } catch (_) {
        if (!stillMine()) return;                   // this attempt was already ended
        return backHome('', CONFIG.brokenLine);     // ElevenLabs did not open the call
      }

      // If the time ran out or the visitor hung up while it was still connecting, close it now.
      if (!stillMine()) {
        try { await opened.endSession(); } catch (_) { /* already closed */ }
        return;
      }
      conversation = opened;
      state.phase = 'live';
      state.status = CONFIG.status.live;
      watchTheMic(opened);                        // Android: keep the microphone's sound engine awake during the call
      micNet = { since: clock.now(), warned: false };   // from now on: has any sound come from the microphone?
      draw();
    }

    // The Hang up button. Also used when the bubble is closed or the page is left during a call.
    async function hangUp() {
      if (state.screen !== 'call') return;
      await backHome(CONFIG.status.hungUp);
    }

    // =================================================================================
    // TYPING INSTEAD
    // =================================================================================

    // The visitor chose "or type instead": show the typing box and the full greeting.
    // Nothing is sent yet, so no conversation is used until the first message goes out.
    function typeInstead() {
      if (!snapshot().canType) return;
      serial++;
      state.screen = 'chat';
      state.phase = 'idle';
      state.messages = [{ who: 'me', text: CONFIG.greeting }];
      state.status = '';
      state.endsAt = 0;
      sessionId = 'c-' + randomHex(24);            // a new code for this chat; the brain keeps each chat's memory under it
      draw();
    }

    // Changed their mind before sending anything: back to the home screen.
    function goBack() {
      if (!snapshot().canGoBack) return;
      state.messages = [];
      backHome('');
    }

    // ONE TYPED MESSAGE.
    async function send(text) {
      text = String(text == null ? '' : text).trim().slice(0, CONFIG.maxChars);
      if (!text || !snapshot().canSend) return;    // nothing typed, not in a chat, or still waiting for the last answer
      const mine = serial;
      state.busy = true;
      say('you', text);
      draw();

      const askedAt = clock.now();
      const reply = await ask(CONFIG.brain, Object.assign({ sessionId, chatInput: text }, whoIAm()), CONFIG.chatTimeoutMs);
      if (serial !== mine) return;                 // the time ran out or the chat was left while we waited: drop this answer
      state.busy = false;

      const said = outputOf(reply);
      // The brain could not be reached, or its answer has no words: the polite "broken" line, and the visitor may try again.
      if (!reply || !said) { say('me', CONFIG.brokenLine); return draw(); }

      // ---- An answer. ----
      if (reply.allowed === true) {
        say('me', said, said.includes(CONFIG.quickTrigger) ? { quick: true } : null);
        state.phase = 'live';
        // The brain's clock is the real one: set ours by the seconds it says are left, counted from the knock.
        const seconds = Number(reply.seconds_left);
        if (seconds >= 0 && seconds <= CONFIG.mostSecondsBelievable) {
          startClock(askedAt + seconds * 1000, state.totalSeconds > 0 && state.endsAt ? state.totalSeconds : seconds);
        }
        return draw();
      }

      // ---- A refusal. ----
      const line = realLine(reply.line);
      if (!line) { say('me', CONFIG.brokenLine); return draw(); }   // a refusal we cannot read: treat it as broken
      if (line === 4) { say('me', said); return draw(); }            // something broke for this one message: the chat stays open
      rememberRefusal(line, 'chat');
      return backHome(line === 3 ? CONFIG.status.timeUp : '', said); // line 1, 2 or 3: this chat is over
    }

    // The bubble window was closed, or the page is being left. A call must not go on unseen.
    function leave() { return hangUp(); }

    draw();
    return { call, hangUp, typeInstead, switchToTyping, goBack, send, leave, look: snapshot, visitorId: () => myVisitorId };
  }
  // ===================================================================================
  // PART 2 - THE LOOK
  // The engine above decides; this part only draws what the engine says and passes the
  // visitor's clicks back to it. It is the "Deck" capsule Drip chose for version 3, with
  // three additions: the CALL pad, the Hang up pad, and the WhatsApp and Email buttons.
  // Nothing here is tested by the dry run (there is no page there): it is checked by eye.
  // ===================================================================================

  // The styles. They are added to the page once, by mount(), and every rule starts with ".av",
  // so nothing here can change the look of the site around the bubble.
  const STYLES = `
/* ---- The bubble's own basics (the site's own styles do not reach in, and these do not reach out) ---- */
/* ":where(.av)" keeps these basics weak, so every rule further down wins over them. */
.av, .av *, .av *::before, .av *::after { box-sizing: border-box; }
.av { font-family: "Bricolage Grotesque", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.5; -webkit-font-smoothing: antialiased; }
:where(.av) :where(p, b, small, i, span, header, section, form, div, a, input) { margin: 0; padding: 0; }
:where(.av) i { font-style: normal; }
:where(.av) button { font: inherit; color: inherit; background: none; border: 0; margin: 0; padding: 0; cursor: pointer; }
:where(.av) a { color: inherit; }
.av :focus-visible { outline: 2px solid rgb(80,160,255); outline-offset: 3px; border-radius: 6px; }
@media (prefers-reduced-motion: reduce) { .av *, .av *::before, .av *::after { animation: none !important; transition: none !important; } }
/* ================= VERSION 3: The Deck (copied unchanged) ================= */
/* The bubble's own settings. --left is the share of call time remaining: 1 = full, 0 = none. The script updates it four times a second. */
.av { --left: 1; --red: 232,36,58; --lcd: #7dffb0; --lcd-dim: #4fbf85; --lcd-bg: #0b1a12; --edge: #41444e; --ink: #f2f2f5; --muted: #a7a9b4;
  --clock: var(--lcd);                                                   /* colour of the timer: green, then red in the last minute */
  --lcdfont: "Share Tech Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--ink); }
.av.is-warn { --clock: #ff5c6c; }

/* ---- The launcher: your face on the label of a spinning record ---- */
.av-fab { position: fixed; right: clamp(14px, 2.2vw, 28px); bottom: clamp(14px, 2.2vw, 28px); z-index: 1500; isolation: isolate; display: flex; align-items: center; gap: 24px; text-align: left; }
.av-fab-label { padding: 9px 14px; border-radius: 6px; background: var(--lcd-bg); border: 1px solid #1f3a2a; color: var(--lcd); font-family: var(--lcdfont); text-transform: uppercase; line-height: 1.25;
  box-shadow: inset 0 2px 8px rgba(0,0,0,.7), 0 8px 30px rgba(0,0,0,.35); text-shadow: 0 0 6px rgba(125,255,176,.5); transition: transform .25s; }
.av-fab-label b { display: block; font-size: .78rem; font-weight: 400; letter-spacing: .05em; }
.av-fab-label small { display: block; font-size: .6rem; color: var(--lcd-dim); letter-spacing: .04em; }
.av-fab:hover .av-fab-label { transform: translateX(-3px); }
.av-face { position: relative; border-radius: 50%; flex: none; background: #1a1d27 url(data:image/webp;base64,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) center/cover; }
.av-fab .av-face { width: 60px; height: 60px; transition: transform .25s;                                            /* the rings are the record's grooves */
  box-shadow: 0 0 0 3px #0b0b0d, 0 0 0 4px #34363e, 0 0 0 8px #0e0e11, 0 0 0 9px #2a2c33, 0 0 0 13px #0e0e11, 0 0 0 14px #34363e, 0 10px 30px rgba(0,0,0,.6); }
.av-fab:hover .av-face, .av-fab:focus-visible .av-face { transform: scale(1.06); }
.av-fab::after { content: ""; position: absolute; right: -14px; bottom: -14px; width: 88px; height: 88px; border-radius: 50%; pointer-events: none;   /* the moving shine that makes the record look like it spins */
  background: conic-gradient(transparent 0 20deg, rgba(255,255,255,.3) 35deg, transparent 50deg 200deg, rgba(255,255,255,.18) 215deg, transparent 230deg);
  -webkit-mask: radial-gradient(circle, transparent 31px, #000 32px); mask: radial-gradient(circle, transparent 31px, #000 32px); animation: av-spin 2.4s linear infinite; }
.av-fab::before { content: ""; position: absolute; right: -6px; bottom: -6px; width: 72px; height: 72px; border-radius: 50%; pointer-events: none; z-index: 1;    /* a turning ring of the four hero colours */
  background: conic-gradient(#e8243a, #b87dff, #40e0c4, #50a0ff, #e8243a); animation: av-spin 6s linear infinite; filter: drop-shadow(0 0 6px rgba(184,125,255,.9));
  -webkit-mask: radial-gradient(circle, transparent 32.5px, #000 33px 35.5px, transparent 36px); mask: radial-gradient(circle, transparent 32.5px, #000 33px 35.5px, transparent 36px); }
.av-face::after { content: ""; position: absolute; right: 1px; bottom: 2px; width: 13px; height: 13px; border-radius: 50%; background: #34d399; border: 2px solid #0b0d13; animation: av-pulse 1.8s infinite; }   /* green dot = it is live */
@keyframes av-pulse { 0% { box-shadow: 0 0 0 0 rgba(52,211,153,.7); } 70% { box-shadow: 0 0 0 9px rgba(52,211,153,0); } 100% { box-shadow: 0 0 0 0 rgba(52,211,153,0); } }
@keyframes av-spin { to { transform: rotate(360deg); } }
.av-fab-ai { display: none; }
.av-fab[aria-expanded="true"] .av-fab-label { display: none; }
@media (max-width: 640px) {
  .av-fab-label { display: none; }
  .av-fab-ai { display: block; position: absolute; left: -8px; top: -10px; font-size: .62rem; font-weight: 700; letter-spacing: .04em; background: var(--lcd); color: var(--lcd-bg); border-radius: 3px; padding: 2px 6px; z-index: 2; }
  .av-live .av-fab[aria-expanded="true"] { display: none; }           /* on a phone the chat sits where the button was */
  .av-fab::before { width: 66px; height: 66px; -webkit-mask: radial-gradient(circle, transparent 29.5px, #000 30px 32.5px, transparent 33px); mask: radial-gradient(circle, transparent 29.5px, #000 30px 32.5px, transparent 33px); }
}

/* ---- The chat window: a slab of brushed metal with a screw in each corner ---- */
.av-chat { position: fixed; z-index: 1600; right: clamp(14px, 2.2vw, 28px); bottom: calc(clamp(14px, 2.2vw, 28px) + 86px);
  width: 340px; padding: 0; /* the site pads every <section>; without this the window is squeezed */ height: min(510px, calc(100% - 120px)); display: flex; flex-direction: column; overflow: hidden; border-radius: 16px; border: 1px solid var(--edge);
  background: repeating-linear-gradient(0deg, rgba(255,255,255,.02) 0 1px, transparent 1px 3px), linear-gradient(180deg, #24262d, #131419);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 24px 60px rgba(0,0,0,.6); animation: av-in .35s ease both; }
.av-chat[hidden] { display: none; }
@keyframes av-in { from { opacity: 0; transform: translateY(24px); } }
.av-chat::before { content: ""; position: absolute; inset: 6px; pointer-events: none; z-index: 5;
  --s: radial-gradient(circle, #8a8e99 0 2px, #0c0d10 2.5px 4px, transparent 4.5px);
  background: var(--s) 0 0/9px 9px no-repeat, var(--s) 100% 0/9px 9px no-repeat, var(--s) 0 100%/9px 9px no-repeat, var(--s) 100% 100%/9px 9px no-repeat; }
@media (max-width: 640px) { .av-live .av-chat { right: 10px; bottom: 10px; width: min(340px, calc(100% - 20px)); height: min(64vh, 470px); height: min(64dvh, 470px); } }

/* ---- Top strip: your face, the green screen (name on the left, time left on the right), the close button ---- */
.av-head { position: relative; display: flex; align-items: center; gap: 10px; padding: 14px 14px 8px 16px; flex: none; }
.av-jog { position: relative; flex: none; display: grid; place-items: center; }
.av-head .av-face { width: 36px; height: 36px; border: 2px solid #8b8f9a; z-index: 1; }
.av-head .av-face::after { width: 11px; height: 11px; right: -2px; bottom: -1px; }
.av-lcd { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--lcd-bg); color: var(--lcd); font-family: var(--lcdfont);
  padding: 6px 10px; border-radius: 6px; box-shadow: inset 0 0 0 1px #1f3a2a, inset 0 2px 8px rgba(0,0,0,.7); text-shadow: 0 0 6px rgba(125,255,176,.5); }
.av-who { min-width: 0; line-height: 1.25; overflow: hidden; }
.av-who b { display: flex; align-items: center; gap: 5px; font-size: .62rem; font-weight: 400; text-transform: uppercase; letter-spacing: .03em; white-space: nowrap; }
.av-tag { font-size: .56rem; background: var(--lcd); color: var(--lcd-bg); border-radius: 3px; padding: 1px 5px; text-shadow: none; }
.av-who small { display: block; font-size: .52rem; color: var(--lcd-dim); text-transform: uppercase; letter-spacing: .03em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.av-timer { flex: none; text-align: right; line-height: 1.05; color: var(--clock); }
.av-timer small { display: block; font-size: .44rem; letter-spacing: .06em; color: var(--lcd-dim); white-space: nowrap; }
.av-time { display: block; font-size: 1.2rem; font-weight: 400; font-variant-numeric: tabular-nums; }
.is-warn .av-time { text-shadow: 0 0 8px rgba(255,92,108,.8); animation: av-blink 1s steps(1) infinite; }             /* last minute: red and blinking */
.is-ended .av-time { animation: none; }
@keyframes av-blink { 50% { opacity: .35; } }
.av-x { flex: none; width: 34px; height: 34px; border-radius: 8px; font-size: 1.3rem; line-height: 1; background: linear-gradient(180deg, #2f323b, #1b1d23); box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 2px 0 #000; }

/* ---- DJ hardware: knobs, LED level ladders, the track line on the screen, and the crossfader ---- */
/* A knob: a metal cap with a white pointer and a coloured light ring. --c is its colour, --turn how far it is turned. */
.av-knob { position: relative; display: block; flex: none; width: 22px; height: 22px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #6b6f7a, #1b1d23 72%);
  box-shadow: 0 0 0 2px #0c0d10, 0 0 0 3px rgba(var(--c), .95), 0 0 12px rgba(var(--c), .75), 0 3px 4px rgba(0,0,0,.6); }
.av-knob::after { content: ""; position: absolute; left: 50%; top: 2px; width: 2px; height: 7px; margin-left: -1px; border-radius: 1px; background: #fff; transform-origin: 50% 9px; transform: rotate(var(--turn, 0deg)); }
/* An LED ladder: a stack of lights (green, amber, red on top). It sits low when idle and jumps while the avatar is answering. */
.av-led { display: block; flex: none; width: 16px; height: 36px; background: linear-gradient(0deg, #34d399 0 55%, #f5c542 55% 80%, #e8243a 80%);
  -webkit-mask: repeating-linear-gradient(0deg, #000 0 3px, transparent 3px 5px); mask: repeating-linear-gradient(0deg, #000 0 3px, transparent 3px 5px);
  clip-path: inset(80% 0 0 0); filter: drop-shadow(0 0 4px rgba(52,211,153,.7)); }
.is-busy .av-led { animation: led-level 1.1s steps(1) infinite; }
.is-busy .av-led + .av-face + .av-led { animation-duration: .9s; animation-delay: .2s; }                    /* the right ladder moves a little differently from the left */
@keyframes led-level { 0% { clip-path: inset(55% 0 0 0); } 15% { clip-path: inset(22% 0 0 0); } 30% { clip-path: inset(40% 0 0 0); } 45% { clip-path: inset(8% 0 0 0); } 60% { clip-path: inset(48% 0 0 0); } 80% { clip-path: inset(30% 0 0 0); } }
/* The track line along the bottom of the green screen: a small waveform; the red playhead moves right as the call time runs out. */
.av-track { position: relative; flex: 0 0 100%; height: 8px; overflow: hidden; background: url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%20270%2024%27%20preserveAspectRatio%3D%27none%27%20fill%3D%27%234fbf85%27%3E%3Crect%20x%3D%270%27%20y%3D%279.5%27%20width%3D%272%27%20height%3D%275%27/%3E%3Crect%20x%3D%273%27%20y%3D%279.5%27%20width%3D%272%27%20height%3D%275%27/%3E%3Crect%20x%3D%276%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%279%27%20y%3D%279.0%27%20width%3D%272%27%20height%3D%276%27/%3E%3Crect%20x%3D%2712%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3Crect%20x%3D%2715%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3Crect%20x%3D%2718%27%20y%3D%278.0%27%20width%3D%272%27%20height%3D%278%27/%3E%3Crect%20x%3D%2721%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%2724%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%2727%27%20y%3D%275.0%27%20width%3D%272%27%20height%3D%2714%27/%3E%3Crect%20x%3D%2730%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3Crect%20x%3D%2733%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%2736%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%2739%27%20y%3D%272.0%27%20width%3D%272%27%20height%3D%2720%27/%3E%3Crect%20x%3D%2742%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%2745%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%2748%27%20y%3D%273.5%27%20width%3D%272%27%20height%3D%2717%27/%3E%3Crect%20x%3D%2751%27%20y%3D%271.5%27%20width%3D%272%27%20height%3D%2721%27/%3E%3Crect%20x%3D%2754%27%20y%3D%274.0%27%20width%3D%272%27%20height%3D%2716%27/%3E%3Crect%20x%3D%2757%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%2760%27%20y%3D%272.5%27%20width%3D%272%27%20height%3D%2719%27/%3E%3Crect%20x%3D%2763%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%2766%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%2769%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%2772%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%2775%27%20y%3D%279.0%27%20width%3D%272%27%20height%3D%276%27/%3E%3Crect%20x%3D%2778%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%2781%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%2784%27%20y%3D%2710.0%27%20width%3D%272%27%20height%3D%274%27/%3E%3Crect%20x%3D%2787%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%2790%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%2793%27%20y%3D%278.0%27%20width%3D%272%27%20height%3D%278%27/%3E%3Crect%20x%3D%2796%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3Crect%20x%3D%2799%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%27102%27%20y%3D%278.0%27%20width%3D%272%27%20height%3D%278%27/%3E%3Crect%20x%3D%27105%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3Crect%20x%3D%27108%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%27111%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%27114%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%27117%27%20y%3D%274.0%27%20width%3D%272%27%20height%3D%2716%27/%3E%3Crect%20x%3D%27120%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%27123%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%27126%27%20y%3D%272.0%27%20width%3D%272%27%20height%3D%2720%27/%3E%3Crect%20x%3D%27129%27%20y%3D%273.0%27%20width%3D%272%27%20height%3D%2718%27/%3E%3Crect%20x%3D%27132%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%27135%27%20y%3D%274.0%27%20width%3D%272%27%20height%3D%2716%27/%3E%3Crect%20x%3D%27138%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%27141%27%20y%3D%272.5%27%20width%3D%272%27%20height%3D%2719%27/%3E%3Crect%20x%3D%27144%27%20y%3D%274.0%27%20width%3D%272%27%20height%3D%2716%27/%3E%3Crect%20x%3D%27147%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%27150%27%20y%3D%273.5%27%20width%3D%272%27%20height%3D%2717%27/%3E%3Crect%20x%3D%27153%27%20y%3D%278.0%27%20width%3D%272%27%20height%3D%278%27/%3E%3Crect%20x%3D%27156%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3Crect%20x%3D%27159%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%27162%27%20y%3D%279.0%27%20width%3D%272%27%20height%3D%276%27/%3E%3Crect%20x%3D%27165%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%27168%27%20y%3D%2710.0%27%20width%3D%272%27%20height%3D%274%27/%3E%3Crect%20x%3D%27171%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%27174%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%27177%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%27180%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%27183%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%27186%27%20y%3D%275.0%27%20width%3D%272%27%20height%3D%2714%27/%3E%3Crect%20x%3D%27189%27%20y%3D%275.0%27%20width%3D%272%27%20height%3D%2714%27/%3E%3Crect%20x%3D%27192%27%20y%3D%275.0%27%20width%3D%272%27%20height%3D%2714%27/%3E%3Crect%20x%3D%27195%27%20y%3D%275.0%27%20width%3D%272%27%20height%3D%2714%27/%3E%3Crect%20x%3D%27198%27%20y%3D%272.5%27%20width%3D%272%27%20height%3D%2719%27/%3E%3Crect%20x%3D%27201%27%20y%3D%272.0%27%20width%3D%272%27%20height%3D%2720%27/%3E%3Crect%20x%3D%27204%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%27207%27%20y%3D%273.0%27%20width%3D%272%27%20height%3D%2718%27/%3E%3Crect%20x%3D%27210%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%27213%27%20y%3D%273.0%27%20width%3D%272%27%20height%3D%2718%27/%3E%3Crect%20x%3D%27216%27%20y%3D%273.0%27%20width%3D%272%27%20height%3D%2718%27/%3E%3Crect%20x%3D%27219%27%20y%3D%271.5%27%20width%3D%272%27%20height%3D%2721%27/%3E%3Crect%20x%3D%27222%27%20y%3D%272.5%27%20width%3D%272%27%20height%3D%2719%27/%3E%3Crect%20x%3D%27225%27%20y%3D%276.0%27%20width%3D%272%27%20height%3D%2712%27/%3E%3Crect%20x%3D%27228%27%20y%3D%275.5%27%20width%3D%272%27%20height%3D%2713%27/%3E%3Crect%20x%3D%27231%27%20y%3D%274.5%27%20width%3D%272%27%20height%3D%2715%27/%3E%3Crect%20x%3D%27234%27%20y%3D%278.0%27%20width%3D%272%27%20height%3D%278%27/%3E%3Crect%20x%3D%27237%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%27240%27%20y%3D%278.0%27%20width%3D%272%27%20height%3D%278%27/%3E%3Crect%20x%3D%27243%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%27246%27%20y%3D%279.0%27%20width%3D%272%27%20height%3D%276%27/%3E%3Crect%20x%3D%27249%27%20y%3D%277.5%27%20width%3D%272%27%20height%3D%279%27/%3E%3Crect%20x%3D%27252%27%20y%3D%2710.0%27%20width%3D%272%27%20height%3D%274%27/%3E%3Crect%20x%3D%27255%27%20y%3D%279.5%27%20width%3D%272%27%20height%3D%275%27/%3E%3Crect%20x%3D%27258%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%27261%27%20y%3D%276.5%27%20width%3D%272%27%20height%3D%2711%27/%3E%3Crect%20x%3D%27264%27%20y%3D%278.5%27%20width%3D%272%27%20height%3D%277%27/%3E%3Crect%20x%3D%27267%27%20y%3D%277.0%27%20width%3D%272%27%20height%3D%2710%27/%3E%3C/svg%3E") center/100% 100% no-repeat; }
.av-track::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: calc((1 - var(--left)) * 100%); background: rgba(11,26,18,.8); }            /* the part already played, dimmed */
.av-track::after { content: ""; position: absolute; top: 0; bottom: 0; left: calc((1 - var(--left)) * 100%); width: 2px; margin-left: -1px; background: #ff5c6c; box-shadow: 0 0 6px #ff5c6c; }   /* the playhead */
/* The mixer strip in the bottom curve: knob, crossfader, knob. The fader slides to YOU while the visitor types and to DRIP while the avatar answers. */
.av-mix { order: 5; flex: none; display: flex; align-items: flex-start; justify-content: center; gap: 12px; height: 58px; padding-top: 3px; }
.av-xf { display: flex; align-items: center; gap: 6px; height: 22px; font: .5rem var(--lcdfont); letter-spacing: .1em; }
.av-xf small:first-child { color: #ff6e7d; text-shadow: 0 0 6px rgba(255,110,125,.7); }
.av-xf small:last-child { color: #34d399; text-shadow: 0 0 6px rgba(52,211,153,.7); }
.av-xf-slot { position: relative; display: block; width: 84px; height: 8px; border-radius: 4px; background: #07080a; box-shadow: inset 0 1px 3px rgba(0,0,0,.9), 0 1px 0 rgba(255,255,255,.1); }
.av-xf-cap { position: absolute; top: 50%; left: 50%; width: 16px; height: 22px; margin: -11px 0 0 -8px; border-radius: 3px; background: linear-gradient(180deg, #9a9ea9, #3a3d47);
  box-shadow: 0 2px 4px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,255,255,.45); transition: left .45s cubic-bezier(.2,.8,.2,1); }
.av-xf-cap::after { content: ""; position: absolute; left: 50%; top: 3px; bottom: 3px; width: 2px; margin-left: -1px; background: #fff; box-shadow: 0 0 6px #fff; }
.is-typing .av-xf-cap { left: 14%; }
.is-busy .av-xf-cap { left: 86%; }
@keyframes deck-vu { from { transform: scaleY(.18); } to { transform: scaleY(1); } }
.av-deco { display: none; }
.av-status, .av-practice { flex: none; font: .62rem var(--lcdfont); letter-spacing: .14em; text-transform: uppercase; text-align: center; padding: 4px 12px; border-bottom: 1px solid #000; }
.av-practice { color: var(--muted); background: rgba(255,255,255,.03); }
.av-status { color: #ff9aa5; background: #2a0f14; }
.av-status[hidden], .av-practice[hidden] { display: none; }

/* ---- The conversation: each message is a channel strip, like the channels on a mixer ---- */
.av-log { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #0e0f13; box-shadow: inset 0 3px 10px rgba(0,0,0,.7); }
.av-msg { max-width: 88%; padding: 8px 12px; border-radius: 6px; font-size: .88rem; line-height: 1.42; overflow-wrap: anywhere; white-space: pre-wrap; }
.av-msg::before { display: block; font: .56rem var(--lcdfont); letter-spacing: .14em; margin-bottom: 3px; }
.av-msg.me { align-self: flex-start; background: #171920; border: 1px solid #2b2e37; border-left: 3px solid #34d399; box-shadow: -8px 0 16px -9px rgba(52,211,153,.9); }
.av-msg.me::before { content: "CH 1 · DRIP"; color: #34d399; }
.av-msg.you { align-self: flex-end; background: #1d1417; border: 1px solid #47262b; border-right: 3px solid rgb(var(--red)); box-shadow: 8px 0 16px -9px rgba(var(--red), .9); }
.av-msg.you::before { content: "CH 2 · YOU"; color: #ff6e7d; text-align: right; }
.av-msg.new { animation: av-pop .25s ease both; }
@keyframes av-pop { from { opacity: 0; transform: translateY(8px); } }
.av-links { align-self: flex-start; display: flex; flex-wrap: wrap; gap: 8px; max-width: 88%; }
.av-links a { display: inline-flex; align-items: center; min-height: 36px; padding: 6px 12px; border-radius: 6px; text-decoration: none; font-size: .8rem; font-weight: 600; border: 1px solid #34d399; background: rgba(52,211,153,.12); }
.av-typing { align-self: flex-start; display: flex; align-items: flex-end; gap: 3px; height: 36px; padding: 8px 12px; border-radius: 6px; background: #171920; border: 1px solid #2b2e37; border-left: 3px solid #34d399; }   /* "typing" = bouncing level bars */
.av-typing i { display: block; width: 4px; height: 18px; border-radius: 1px; background: #34d399; transform-origin: bottom; animation: deck-vu .6s infinite alternate ease-in-out; }
.av-typing i:nth-child(2) { animation-delay: .15s; } .av-typing i:nth-child(3) { animation-delay: .3s; } .av-typing i:nth-child(4) { animation-delay: .1s; } .av-typing i:nth-child(5) { animation-delay: .25s; }

/* ---- The four big tap buttons: glowing rubber pads ---- */
.av-quick { align-self: stretch; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 2px; }
.av-quick button { position: relative; min-height: 54px; padding: 8px 10px; border-radius: 10px; border: 1px solid rgb(var(--c)); text-transform: uppercase; letter-spacing: .06em; font-size: .72rem; font-weight: 700; line-height: 1.2; text-align: center;
  background: radial-gradient(120% 120% at 50% 0%, rgba(var(--c), .8), rgba(var(--c), .22) 70%); box-shadow: 0 0 20px rgba(var(--c), .55), inset 0 1px 0 rgba(255,255,255,.32), inset 0 -4px 0 rgba(0,0,0,.4);
  transition: filter .15s, transform .1s; animation: pad-breathe 2.6s ease-in-out infinite; text-shadow: 0 1px 2px rgba(0,0,0,.6); }
.av-quick button::after { content: ""; position: absolute; right: 7px; top: 7px; width: 5px; height: 5px; border-radius: 50%; background: #fff; box-shadow: 0 0 6px 2px rgb(var(--c)); }   /* the pad's little light */
.av-quick button:nth-child(2) { animation-delay: .65s; } .av-quick button:nth-child(3) { animation-delay: 1.3s; } .av-quick button:nth-child(4) { animation-delay: 1.95s; }
@keyframes pad-breathe { 50% { box-shadow: 0 0 34px rgba(var(--c), .95), inset 0 1px 0 rgba(255,255,255,.32), inset 0 -4px 0 rgba(0,0,0,.4); filter: brightness(1.18); } }
.av-quick button:hover { filter: brightness(1.25); }
.av-quick button:active { transform: translateY(2px); filter: brightness(1.6); box-shadow: 0 0 26px rgba(var(--c), .8), inset 0 -1px 0 rgba(0,0,0,.4); }   /* a pressed pad sinks and flashes */
.is-ended .av-quick button { opacity: .4; pointer-events: none; }

/* ---- The typing row: a green screen to type on, and a glowing PLAY button to send ---- */
.av-form { flex: none; display: flex; gap: 8px; padding: 10px 12px 12px; border-top: 1px solid #000; box-shadow: inset 0 1px 0 rgba(255,255,255,.07); }
.av-form input { flex: 1; min-width: 0; font-family: var(--lcdfont); font-size: 1rem; color: var(--lcd); background: var(--lcd-bg); border: 1px solid #1f3a2a; border-radius: 8px; padding: 0 14px; min-height: 44px; box-shadow: inset 0 2px 8px rgba(0,0,0,.7); }
.av-form input::placeholder { color: #3f8f66; }
.av-form input:focus { outline: 2px solid var(--lcd-dim); outline-offset: 1px; }
.av-form input:disabled { opacity: .5; }
.av-send { flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; color: #fff; border: 2px solid #0c0d10;
  background: conic-gradient(#2a2c34, #6a6d76, #2a2c34, #6a6d76, #2a2c34); box-shadow: 0 0 0 2px #34d399, 0 0 16px rgba(52,211,153,.8); color: #7dffb0; }
.is-busy .av-send { animation: av-blink 1s steps(1) infinite; }                     /* blinks while the avatar is answering, like a deck that is cueing */
.av-send[disabled] { opacity: .45; cursor: default; }
.av-send svg { width: 18px; height: 18px; }
/* ---- The capsule shape, part 1: the round layout and the glowing-edge timer ---- */
/* --ring is the colour of the timer edge: the four hero colours in a circle, or plain red in the last minute */
[data-family="round"] { --ring: conic-gradient(#34d399, #40e0c4 20%, #50a0ff 45%, #b87dff 70%, #e8243a); }
[data-family="round"].is-warn { --ring: linear-gradient(#ff5c6c, #ff5c6c); }
/* Coloured stage light falling on the metal: red and violet from the top, teal and blue from the bottom */
[data-family="round"] .av-chat { border: 0;
  background: radial-gradient(150px 110px at 10% 7%, rgba(232,36,58,.3), transparent 70%), radial-gradient(150px 110px at 90% 7%, rgba(184,125,255,.3), transparent 70%),
    radial-gradient(160px 110px at 12% 95%, rgba(64,224,196,.26), transparent 70%), radial-gradient(160px 110px at 88% 95%, rgba(80,160,255,.28), transparent 70%),
    repeating-linear-gradient(0deg, rgba(255,255,255,.02) 0 1px, transparent 1px 3px), linear-gradient(180deg, #24262d, #131419);
  box-shadow: 0 0 26px rgba(64,224,196,.3), 0 0 70px rgba(184,125,255,.2), 0 24px 60px rgba(0,0,0,.6); }
[data-family="round"].is-warn .av-chat { box-shadow: 0 0 30px rgba(255,92,108,.5), 0 0 70px rgba(255,92,108,.2), 0 24px 60px rgba(0,0,0,.6); }
/* The timer is the edge of the window itself: a ring that is full at 5:00 and empties as time runs out.
   Two layers: the colours, and on top a grey cover over the part of the ring that is already used up. */
[data-family="round"] .av-chat::after, [data-family="round"] .av-chat::before { content: ""; display: block; position: absolute; inset: 0; border-radius: inherit; padding: 4px; pointer-events: none; z-index: 6;
  background: conic-gradient(transparent calc(var(--left) * 360deg), #23252c 0), var(--ring);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; }
/* The second copy is wider and blurred: it is the soft glow the ring throws onto the inside of the window */
[data-family="round"] .av-chat::before { padding: 9px; z-index: 5; filter: blur(7px); opacity: .85;
  background: conic-gradient(transparent calc(var(--left) * 360deg), #15161b 0), var(--ring); }       /* the used-up part glows dark, so it does not show */
/* Top cap: your face on a small record, then the green screen and the close button side by side */
[data-family="round"] .av-head { flex-wrap: wrap; justify-content: center; gap: 8px; padding: 16px 0 9px; border-bottom: 1px solid #000; box-shadow: 0 1px 0 rgba(255,255,255,.07); }
[data-family="round"] .av-jog { flex: 0 0 100%; display: flex; align-items: center; justify-content: center; gap: 12px; height: 62px; }
[data-family="round"] .av-jog .av-knob { align-self: flex-end; margin-bottom: 1px; }
[data-family="round"] .av-head .av-face { width: 52px; height: 52px; margin: 0 16px; border: 0; box-shadow: 0 0 0 2px #0b0b0d, 0 0 0 3px #4a4d57; }
/* Around your face: a ring of the four hero colours that keeps turning (faster while the avatar answers), then a ring of tick marks, like a jog wheel */
[data-family="round"] .av-jog::before, [data-family="round"] .av-jog::after { content: ""; position: absolute; left: 50%; top: 50%; border-radius: 50%; pointer-events: none; }
[data-family="round"] .av-jog::before { width: 72px; height: 72px; margin: -36px 0 0 -36px; background: conic-gradient(#e8243a, #b87dff, #40e0c4, #50a0ff, #e8243a);
  -webkit-mask: radial-gradient(circle, transparent 30.5px, #000 31px 35px, transparent 35.5px); mask: radial-gradient(circle, transparent 30.5px, #000 31px 35px, transparent 35.5px);
  animation: av-spin 6s linear infinite; filter: drop-shadow(0 0 5px rgba(184,125,255,.8)); }
[data-family="round"].is-busy .av-jog::before { animation-duration: 1.2s; }
[data-family="round"] .av-jog::after { width: 84px; height: 84px; margin: -42px 0 0 -42px; background: repeating-conic-gradient(#7a7e89 0 2deg, transparent 2deg 12deg);
  -webkit-mask: radial-gradient(circle, transparent 38px, #000 38.5px 41.5px, transparent 42px); mask: radial-gradient(circle, transparent 38px, #000 38.5px 41.5px, transparent 42px); }
[data-family="round"] .av-head .av-face::after { right: 0; bottom: 1px; }
[data-family="round"] .av-lcd { flex: 0 0 200px; flex-wrap: wrap; row-gap: 3px; padding: 5px 9px 6px; border-radius: 10px; }
[data-family="round"] .av-lcd .av-who { flex: 1; }
[data-family="round"] .av-x { width: 30px; height: 30px; border-radius: 50%; font-size: 1.15rem; }
[data-family="round"] .av-log { padding: 10px 26px; background: radial-gradient(90% 55% at 50% 0%, rgba(80,160,255,.1), transparent), radial-gradient(90% 55% at 50% 100%, rgba(184,125,255,.09), transparent), #0b0c10; }
/* Bottom cap: the typing row, then the mixer strip in the curve below it */
[data-family="round"] .av-form { order: 4; justify-content: center; padding: 10px 0 6px; }
[data-family="round"] .av-form input { flex: 0 1 172px; border-radius: 999px; }
[data-family="round"] .av-form input::placeholder { font-size: .8rem; }            /* smaller hint text, so "Type your message" fits the shorter box */
/* ---- The capsule shape, part 2: round at both ends, straight sides ---- */
[data-shape="pill"] .av-chat { border-radius: 170px; }
[data-shape="pill"] .av-lcd { flex-basis: 224px; }
[data-shape="pill"] .av-log { padding: 10px 18px; }
[data-shape="pill"] .av-form input { flex-basis: 204px; }
/* ---- Phones: stay above the keyboard ---- */
/* The script sets two numbers on the bubble: --kb = how many pixels the keyboard covers at the bottom of the screen,
   --vvh = the height of the part of the screen that is still visible. */
@media (max-width: 640px) {
  .av-live .av-chat { bottom: calc(10px + var(--kb, 0px)); }                                   /* lift the chat by the keyboard's height */
  /* While the keyboard is open there is little room. So the chat uses all the height that is left,
     its ends become less round (so no text is cut off by the curve), and the jog wheel, knobs and mixer strip fold away. */
  .av-live.is-kb .av-chat { height: min(470px, calc(var(--vvh, 100vh) - 20px)); border-radius: 40px; }
  .av-live.is-kb .av-jog, .av-live.is-kb .av-mix { display: none; }
  .av-live.is-kb .av-head { padding: 12px 0 8px; }
  .av-live.is-kb .av-form { padding: 8px 0 12px; }
  .av-live.is-kb .av-log { padding: 8px 14px; }
}

/* ================= VERSION 4 ADDITIONS ================= */
/* A little taller than version 3, because the WhatsApp and Email row is new. */
.av-live .av-chat { height: min(548px, calc(100% - 120px)); }
@media (max-width: 640px) { .av-live .av-chat { height: min(72vh, 510px); height: min(72dvh, 510px); } .av-live.is-kb .av-chat { height: min(510px, calc(var(--vvh, 100vh) - 20px)); } }
.av [hidden] { display: none !important; }

/* The close button. Drip missed it on his phone on 30 Dec: it was small, dark and looked like one more knob.
   Now it is red and bigger, and an unseen edge around it makes it easier to hit with a thumb. */
.av-live .av-head .av-x { position: relative; width: 38px; height: 38px; border-radius: 50%; font-size: 1.5rem; font-weight: 700; color: #fff; border: 1px solid #ff6e7d;
  background: linear-gradient(180deg, #e8243a, #9c1022); box-shadow: inset 0 1px 0 rgba(255,255,255,.35), 0 0 12px rgba(232,36,58,.55), 0 2px 0 #000; }
.av-live .av-head .av-x::after { content: ""; position: absolute; inset: -5px; border-radius: 50%; }

/* The status strip: calm green normally, red only in the last minute. */
.av .av-status { color: #7dffb0; background: rgba(125,255,176,.07); text-transform: none; letter-spacing: .04em; font-size: .68rem; line-height: 1.35; padding: 5px 30px; }
.av.is-warn .av-status { color: #ff9aa5; background: #2a0f14; text-transform: uppercase; letter-spacing: .14em; font-size: .62rem; }

/* ---- The home screen: the big CALL pad, and "or type instead" under it ---- */
.av-home { order: 4; flex: none; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px 0 2px; border-top: 1px solid #000; box-shadow: inset 0 1px 0 rgba(255,255,255,.07); }
.av-callpad { --c: 52,211,153; position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-width: 212px; min-height: 54px; padding: 8px 24px; border-radius: 999px; border: 1px solid rgb(var(--c));
  text-transform: uppercase; letter-spacing: .14em; font-size: .9rem; font-weight: 800; text-shadow: 0 1px 2px rgba(0,0,0,.6);
  background: radial-gradient(120% 120% at 50% 0%, rgba(var(--c), .85), rgba(var(--c), .25) 70%);
  box-shadow: 0 0 22px rgba(var(--c), .6), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -4px 0 rgba(0,0,0,.4);
  animation: pad-breathe 2.6s ease-in-out infinite; transition: filter .15s, transform .1s; }
.av-callpad:hover { filter: brightness(1.2); }
.av-callpad:active { transform: translateY(2px); filter: brightness(1.5); }
.av-callpad svg, .av-hang svg { width: 20px; height: 20px; flex: none; }
.av-typelink, .av-back { min-height: 36px; padding: 4px 14px; font-family: var(--lcdfont); font-size: .68rem; letter-spacing: .12em; text-transform: uppercase; color: var(--lcd); text-shadow: 0 0 6px rgba(125,255,176,.45); text-decoration: underline; text-underline-offset: 4px; }
.av-back { order: 4; flex: none; align-self: center; min-height: 28px; color: var(--lcd-dim); }

/* ---- On a call: what the avatar is doing, and the red HANG UP pad ---- */
.av-oncall { order: 4; flex: none; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 10px 0 6px; border-top: 1px solid #000; box-shadow: inset 0 1px 0 rgba(255,255,255,.07); }
.av-mode { min-width: 124px; text-align: center; font-family: var(--lcdfont); font-size: .62rem; letter-spacing: .1em; text-transform: uppercase; color: var(--lcd); background: var(--lcd-bg); border: 1px solid #1f3a2a; border-radius: 999px; padding: 10px 10px; box-shadow: inset 0 2px 8px rgba(0,0,0,.7); text-shadow: 0 0 6px rgba(125,255,176,.5); }
.av-hang { --c: 232,36,58; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 18px; border-radius: 999px; border: 1px solid rgb(var(--c)); font-size: .72rem; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; text-shadow: 0 1px 2px rgba(0,0,0,.6);
  background: radial-gradient(120% 120% at 50% 0%, rgba(var(--c), .9), rgba(var(--c), .3) 70%); box-shadow: 0 0 18px rgba(var(--c), .6), inset 0 1px 0 rgba(255,255,255,.3), inset 0 -3px 0 rgba(0,0,0,.4); transition: filter .15s, transform .1s; }
.av-hang:hover { filter: brightness(1.2); }
.av-hang:active { transform: translateY(2px); }
.av-hang svg { transform: rotate(135deg); }
/* On a call the crossfader shows who is talking: DRIP while the avatar speaks, YOU while it listens. */
.av.is-listening .av-xf-cap { left: 14%; }

/* ---- WhatsApp and Email: on every screen, always ---- */
.av-contact { order: 4; flex: none; display: flex; justify-content: center; gap: 8px; padding: 4px 0 4px; }
.av-contact a { display: inline-flex; align-items: center; justify-content: center; min-width: 108px; min-height: 32px; padding: 4px 12px; border-radius: 999px; text-decoration: none; font-family: var(--lcdfont); font-size: .64rem; letter-spacing: .1em; text-transform: uppercase;
  border: 1px solid var(--edge); background: linear-gradient(180deg, #2f323b, #1b1d23); box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 2px 0 #000; }
.av-contact .av-wa { border-color: #34d399; color: #7dffb0; }
.av-contact .av-mail { border-color: #50a0ff; color: #a9d0ff; }
.av-contact a:hover { filter: brightness(1.25); }
`;

  // The moves ElevenLabs' kit, the fonts and the two contact links need. (Kept here, next to the look.)
  const LOOK = {
    // ElevenLabs' own browser kit, version 1.45.0, fixed so it cannot change under us. "fingerprint" is
    // the file's fingerprint: if the file that arrives differs by one byte, the browser refuses to run it.
    // The kit is 1.3 MB, so it is NOT loaded with the page: it is fetched when the bubble is first opened.
    kitUrl: 'https://cdn.jsdelivr.net/npm/@elevenlabs/client@1.45.0/dist/lib.iife.js',
    kitFingerprint: 'sha384-NT3QnUoaYaYDhUzlUem07239vT+Ad76NSJ6KpKcI125vmAW0VNO8+RsanI6U3PvY',
    kitWaitMs: 15000,
    fontsUrl: 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,200..800&family=Share+Tech+Mono&display=swap',
    whatsappLink: 'https://wa.me/919667753855',
    emailLink: 'mailto:info@soundofdrip.com',
    // The clock shows this before a conversation starts. The real number comes from the brain.
    secondsShownAtRest: 180,
    lastMinuteText: 'Less than 1 minute left',
    // The four big tap buttons. "say" is the message the button sends for the visitor; "c" is its colour.
    quick: [
      { label: 'Book Drip live', say: 'I want to book Drip live',     c: '232,36,58'   },
      { label: 'AI films',       say: 'Tell me about your AI films',  c: '184,125,255' },
      { label: 'AI agents',      say: 'Tell me about your AI agents', c: '64,224,196'  },
      { label: 'Just exploring', say: "I'm just exploring",           c: '80,160,255'  },
    ],
    // Two small drawings (a telephone handset and a "play" triangle), as outlines.
    phoneShape: 'M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25c1.1.37 2.3.57 3.6.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.6 21 3 13.4 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02z',
    playShape: 'M8 5.5v13l11-6.5z',
  };

  // Put the bubble on the page. "options.deps" can replace any real part with a stand-in
  // (the practice page does this, so it can be tried without a call or a microphone).
  // The "open" of the bubble that is on the page right now (none until one is put there).
  // Kept private in here: a page can ask for the bubble to be opened, and nothing more.
  let openTheBubbleOnThePage = null;

  function mount(options) {
    options = options || {};
    if (document.getElementById('sod-avatar')) return null;          // never two bubbles on one page

    // ---- Small tools for building the page. Every text goes in as plain text (textContent),
    // never as HTML, so nothing a visitor or the avatar writes can run as code. ----
    const make = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const put = (parent, ...children) => { for (const child of children) parent.appendChild(child); return parent; };
    const drawing = (shape) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', shape); path.setAttribute('fill', 'currentColor');
      svg.appendChild(path);
      return svg;
    };
    const knob = (colour, turn) => { const k = make('i', 'av-knob'); k.style.setProperty('--c', colour); k.style.setProperty('--turn', turn); return k; };

    // ---- The styles and the two fonts, added once ----
    if (!document.getElementById('sod-avatar-styles')) {
      const style = make('style'); style.id = 'sod-avatar-styles'; style.textContent = STYLES;
      document.head.appendChild(style);
    }
    if (!document.querySelector('link[href*="Share+Tech+Mono"]')) {
      const fonts = make('link'); fonts.rel = 'stylesheet'; fonts.href = LOOK.fontsUrl;
      document.head.appendChild(fonts);
    }

    // ---- Build the bubble: the round launcher button, and the capsule window ----
    const root = make('div', 'av av-live'); root.id = 'sod-avatar';
    root.dataset.shape = 'pill'; root.dataset.family = 'round';

    const fab = make('button', 'av-fab'); fab.type = 'button';
    fab.setAttribute('aria-haspopup', 'dialog'); fab.setAttribute('aria-expanded', 'false');
    const fabLabel = put(make('span', 'av-fab-label'), make('b', '', 'Talk to my AI avatar'), make('small', '', 'Ask about music, films, events or AI'));
    const fabAi = make('span', 'av-fab-ai', 'AI'); fabAi.setAttribute('aria-hidden', 'true');
    put(fab, fabLabel, put(make('span', 'av-face'), fabAi));

    const chat = make('section', 'av-chat'); chat.setAttribute('role', 'dialog'); chat.setAttribute('aria-label', "Talk to Drip's AI avatar"); chat.hidden = true;

    // Top: the jog wheel with Drip's face, the green screen (name and time left), the close button.
    const jog = put(make('span', 'av-jog'), knob('232,36,58', '-50deg'), make('i', 'av-led'), make('span', 'av-face'), make('i', 'av-led'), knob('184,125,255', '35deg'));
    jog.setAttribute('aria-hidden', 'true');
    const who = put(make('div', 'av-who'), put(make('b', '', "Drip's AI avatar "), make('span', 'av-tag', 'AI')), make('small', '', 'Music \u00b7 films \u00b7 events \u00b7 AI'));
    const time = make('b', 'av-time', '3:00');
    const timer = put(make('div', 'av-timer'), make('small', '', 'TIME LEFT'), time); timer.setAttribute('role', 'timer'); timer.setAttribute('aria-label', 'Time left');
    const track = make('span', 'av-track'); track.setAttribute('aria-hidden', 'true');
    const closeBtn = make('button', 'av-x', '\u00d7'); closeBtn.type = 'button'; closeBtn.setAttribute('aria-label', 'Close');
    const head = put(make('header', 'av-head'), jog, put(make('div', 'av-lcd'), who, timer, track), closeBtn);

    // Bottom curve: knob, crossfader, knob.
    const mix = put(make('div', 'av-mix'), knob('64,224,196', '-20deg'),
      put(make('span', 'av-xf'), make('small', '', 'YOU'), put(make('span', 'av-xf-slot'), make('i', 'av-xf-cap')), make('small', '', 'DRIP')),
      knob('80,160,255', '55deg'));
    mix.setAttribute('aria-hidden', 'true');

    const status = make('p', 'av-status'); status.setAttribute('role', 'status'); status.hidden = true;
    const log = make('div', 'av-log'); log.setAttribute('role', 'log'); log.setAttribute('aria-live', 'polite'); log.setAttribute('aria-label', 'Conversation');

    // Home screen: the CALL pad and "or type instead".
    const callPad = put(make('button', 'av-callpad'), drawing(LOOK.phoneShape), make('span', '', 'Call me')); callPad.type = 'button';
    const typeLink = make('button', 'av-typelink', 'or type instead'); typeLink.type = 'button';
    const homeRow = put(make('div', 'av-home'), callPad, typeLink);

    // Call screen: what the avatar is doing, and HANG UP.
    const modeChip = make('span', 'av-mode', 'Connecting');
    const hangPad = put(make('button', 'av-hang'), drawing(LOOK.phoneShape), make('span', '', 'Hang up')); hangPad.type = 'button';
    // Shown in place of the "Listening" chip while the "I can't hear you" warning is up.
    const switchLink = make('button', 'av-typelink', 'type instead'); switchLink.type = 'button'; switchLink.hidden = true;
    const callRow = put(make('div', 'av-oncall'), modeChip, switchLink, hangPad);

    // Typing screen: "back" (only before the first message), the typing box, the send button.
    const backLink = make('button', 'av-back', '\u2039 back'); backLink.type = 'button';
    const input = make('input'); input.id = 'sod-avatar-input'; input.type = 'text'; input.maxLength = CONFIG.maxChars;
    input.placeholder = 'Type your message'; input.setAttribute('aria-label', 'Type your message'); input.setAttribute('enterkeyhint', 'send'); input.autocomplete = 'off';
    const sendBtn = put(make('button', 'av-send'), drawing(LOOK.playShape)); sendBtn.type = 'submit'; sendBtn.setAttribute('aria-label', 'Send');
    const form = put(make('form', 'av-form'), input, sendBtn); form.autocomplete = 'off';

    // WhatsApp and Email: always on screen, because on a call the avatar does not read them aloud.
    const waLink = make('a', 'av-wa', 'WhatsApp'); waLink.href = LOOK.whatsappLink; waLink.target = '_blank'; waLink.rel = 'noopener';
    waLink.setAttribute('aria-label', 'Message Drip on WhatsApp, +91 96677 53855');
    const mailLink = make('a', 'av-mail', 'Email'); mailLink.href = LOOK.emailLink; mailLink.setAttribute('aria-label', 'Email Drip at info@soundofdrip.com');
    const contact = put(make('div', 'av-contact'), waLink, mailLink);

    put(chat, head, mix, status, log, homeRow, callRow, backLink, form, contact);
    put(root, fab, chat);
    document.body.appendChild(root);

    // ---- Drawing what the engine says ----
    const TOUCH_SCREEN = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    let isOpen = false;
    let shown = null;          // the last picture the engine sent
    let logKey = '';           // a short note of what the conversation box holds, so it is only redrawn when it changes
    let lastCount = 0;
    let lastScreen = '';

    const clockText = (seconds) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

    function drawLog(picture) {
      const key = picture.messages.length + '|' + (picture.messages.length ? picture.messages[picture.messages.length - 1].text : '') + '|' + picture.screen + '|' + picture.busy + '|' + picture.canSend;
      if (key === logKey) return;
      logKey = key;
      log.textContent = '';
      picture.messages.forEach((message, index) => {
        const isNew = index >= lastCount;
        put(log, make('div', 'av-msg ' + (message.who === 'you' ? 'you' : 'me') + (isNew ? ' new' : ''), message.text));
        // The four big tap buttons, under the answer that asks "what can I help you with?" (typed chats only).
        if (message.quick && index === picture.messages.length - 1 && picture.screen === 'chat') {
          const grid = make('div', 'av-quick');
          for (const item of LOOK.quick) {
            const pad = make('button', '', item.label); pad.type = 'button'; pad.style.setProperty('--c', item.c);
            pad.addEventListener('click', () => { engine.send(item.say); });
            grid.appendChild(pad);
          }
          log.appendChild(grid);
        }
      });
      lastCount = picture.messages.length;
      // While a typed answer is on its way: five bouncing level bars.
      if (picture.busy) {
        const bars = make('div', 'av-typing'); bars.setAttribute('aria-label', 'Drip is typing');
        for (let i = 0; i < 5; i++) bars.appendChild(make('i'));
        log.appendChild(bars);
      }
      log.scrollTop = log.scrollHeight;
    }

    function render(picture) {
      shown = picture;
      const running = picture.secondsLeft !== null;
      const total = picture.totalSeconds > 0 ? picture.totalSeconds : LOOK.secondsShownAtRest;
      // --left is the share of time remaining (1 = full, 0 = none): the glowing edge and the track line read it.
      root.style.setProperty('--left', running ? Math.min(1, picture.secondsLeft / total).toFixed(4) : '1');
      time.textContent = clockText(running ? picture.secondsLeft : LOOK.secondsShownAtRest);

      const speaking = picture.screen === 'call' && picture.mode === 'speaking';
      root.classList.toggle('is-warn', running && picture.lastMinute);
      root.classList.toggle('is-busy', picture.busy || speaking);                    // the level lights jump while the avatar answers or speaks
      root.classList.toggle('is-listening', picture.screen === 'call' && picture.mode === 'listening');
      root.classList.toggle('is-typing', picture.screen === 'chat' && input.value.length > 0 && !picture.busy);

      // The "I can't hear you" warning is never covered by the last-minute label.
      const statusText = running && picture.lastMinute && !picture.cantHear ? LOOK.lastMinuteText : picture.status;
      status.textContent = statusText;
      status.hidden = !statusText;

      // Which of the three rows is showing.
      homeRow.hidden = picture.screen !== 'home' || (!picture.canCall && !picture.canType);
      callPad.hidden = !picture.canCall;
      typeLink.hidden = !picture.canType;
      typeLink.textContent = picture.canCall ? 'or type instead' : 'type a message';
      callRow.hidden = picture.screen !== 'call';
      modeChip.textContent = picture.phase !== 'live' ? 'Connecting' : speaking ? 'Drip is speaking' : 'Listening';
      modeChip.hidden = picture.canSwitchToTyping;
      switchLink.hidden = !picture.canSwitchToTyping;
      form.hidden = picture.screen !== 'chat';
      backLink.hidden = !picture.canGoBack;
      sendBtn.disabled = !picture.canSend;

      drawLog(picture);
      // Arriving on the typing screen: put the cursor in the box (not on phones, where that would pop the keyboard up).
      if (picture.screen === 'chat' && lastScreen !== 'chat' && isOpen && !TOUCH_SCREEN) input.focus({ preventScroll: true });
      lastScreen = picture.screen;
    }

    // ---- The real outside world (each part can be replaced by options.deps) ----
    let kitLoading = null;
    function loadKit() {
      const ready = () => (window.ElevenLabsClient && window.ElevenLabsClient.Conversation) || null;
      if (ready()) return Promise.resolve(ready());
      if (kitLoading) return kitLoading;
      kitLoading = new Promise((resolve) => {
        const done = (kit) => { clearTimeout(giveUp); if (!kit) kitLoading = null; resolve(kit); };   // a failed load may be tried again on the next press
        const giveUp = setTimeout(() => done(null), LOOK.kitWaitMs);
        const tag = document.createElement('script');
        tag.src = LOOK.kitUrl; tag.integrity = LOOK.kitFingerprint; tag.crossOrigin = 'anonymous'; tag.async = true;
        tag.onload = () => done(ready());
        tag.onerror = () => done(null);
        document.head.appendChild(tag);
      });
      return kitLoading;
    }
    // A tester's link looks like soundofdrip.com/?tester=CODE. Keep the code, so it also works on the next page.
    try {
      const code = new URLSearchParams(window.location.search).get('tester');
      if (code && code.trim()) window.localStorage.setItem(CONFIG.testerKey, code.trim().slice(0, 40));
    } catch (_) { /* no storage, or no code: carry on */ }

    const realDeps = {
      fetchFn: (url, request) => window.fetch(url, request),
      getKit: loadKit,
      // Ask once for the microphone, then let go of it; the kit opens its own when the call starts.
      askForMic: async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((t) => t.stop());
          return true;
        } catch (_) { return false; }
      },
      store: { get: (key) => window.localStorage.getItem(key), set: (key, value) => window.localStorage.setItem(key, value) },
      clock: {
        now: () => Date.now(),
        every: (job, ms) => { const id = setInterval(job, ms); return () => clearInterval(id); },
        after: (job, ms) => { const id = setTimeout(job, ms); return () => clearTimeout(id); },
      },
      random: () => Math.random(),
      randomHex: (length) => Array.from(window.crypto.getRandomValues(new Uint8Array(Math.ceil(length / 2))), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length),
    };
    const engine = createBubble(Object.assign({}, realDeps, options.deps || {}, { ui: { draw: render } }));

    // ---- Opening and closing the window ----
    function open() {
      isOpen = true; addTheBackStep(); chat.hidden = false; fab.setAttribute('aria-expanded', 'true');
      log.scrollTop = log.scrollHeight;
      // Warm up: start fetching the call kit now, so a press of CALL does not wait for it.
      try { const warm = (options.deps && options.deps.getKit) || loadKit; Promise.resolve(warm()).catch(() => {}); } catch (_) { /* the press of CALL will try again */ }
    }
    function close() {
      isOpen = false; chat.hidden = true; fab.setAttribute('aria-expanded', 'false');
      forgetTheBackStep();                          // so the visitor's next Back is an ordinary one
      engine.leave();                               // a call must not go on behind a closed window
      fab.focus({ preventScroll: true });
    }
    // ---- The phone's BACK button closes the chat, not the website ----
    // Found by Drip on 30 Dec: with the chat open, Back left the whole site. So opening the chat on a phone
    // adds one step to the browser's history. Back then takes that step away, and we close the chat.
    // Only on small screens: on a computer Back keeps its usual meaning.
    const ourStep = () => { try { return Boolean(window.history.state && window.history.state.sodAvatarOpen); } catch (_) { return false; } };
    let addressAtOpen = '';                         // the page's address when the chat was opened
    let linkTappedAt = 0;                           // when a link was last tapped
    function addTheBackStep() {
      addressAtOpen = window.location.href;
      if (!window.matchMedia('(max-width: 640px)').matches || ourStep()) return;
      try { window.history.pushState({ ...(window.history.state || {}), sodAvatarOpen: true }, ''); } catch (_) { /* the browser refused: Back works as before */ }
    }
    // Closed with the X: take our step away again, or the visitor would have to press Back twice.
    function forgetTheBackStep() { if (ourStep()) { try { window.history.back(); } catch (_) { /* leave it */ } } }
    // A jump inside the page (a menu link to #music) fires this event too. That is not Back, so the chat stays:
    // after a jump the address is a different one, or a link was tapped a moment ago.
    document.addEventListener('click', (event) => { if (event.target && event.target.closest && event.target.closest('a[href]')) linkTappedAt = Date.now(); }, true);
    window.addEventListener('popstate', () => {
      if (isOpen && !ourStep() && window.location.href === addressAtOpen && Date.now() - linkTappedAt > 1000) close();
    });

    // Open the window if it is closed. If it is already open (perhaps in the middle of a conversation), leave it exactly as it is.
    function openIfClosed() { if (!isOpen) open(); }
    openTheBubbleOnThePage = openIfClosed;
    const conversationIsRunning = () => Boolean(shown) && (shown.screen === 'call' || (shown.screen === 'chat' && shown.phase === 'live'));

    // ---- The visitor's clicks, passed to the engine ----
    fab.addEventListener('click', () => (isOpen ? close() : open()));
    closeBtn.addEventListener('click', close);
    callPad.addEventListener('click', () => { engine.call(); });
    hangPad.addEventListener('click', () => { engine.hangUp(); });
    typeLink.addEventListener('click', () => { engine.typeInstead(); });
    switchLink.addEventListener('click', () => { engine.switchToTyping(); });
    backLink.addEventListener('click', () => { input.value = ''; engine.goBack(); });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!shown || !shown.canSend || !input.value.trim()) return;
      const text = input.value; input.value = '';
      engine.send(text);
      if (!TOUCH_SCREEN) input.focus({ preventScroll: true });
    });
    input.addEventListener('input', () => { if (shown) render(shown); });   // the crossfader slides to YOU while the visitor types
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && isOpen && !conversationIsRunning()) close(); });

    // ---- One conversation a day: do not let a stray click end it ----
    // While a call or chat is running, a link to another page opens in a NEW TAB, so this page
    // (and the conversation on it) stays. Jumps within the same page are left alone.
    document.addEventListener('click', (event) => {
      // A page's own "Talk to my AI avatar" button (it carries data-sod-avatar-open): open the bubble
      // and do NOT follow the link. A click with Ctrl, Cmd or Shift, or with another mouse button, is
      // left alone, so "open in a new tab" still goes to the link's own address.
      const opener = event.target && event.target.closest ? event.target.closest('[data-sod-avatar-open]') : null;
      if (opener) {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        openIfClosed();
        return;
      }
      if (!conversationIsRunning() || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      let to = null;
      try { to = new URL(link.href, window.location.href); } catch (_) { return; }
      if (to.protocol !== 'http:' && to.protocol !== 'https:') return;                                         // mailto:, tel: and the like
      if (to.origin === window.location.origin && to.pathname === window.location.pathname && to.search === window.location.search) return;   // the same page
      event.preventDefault();
      window.open(to.href, '_blank', 'noopener');
    }, true);
    // If the visitor closes or reloads the tab during a conversation, the browser asks "Leave site?" first.
    window.addEventListener('beforeunload', (event) => { if (conversationIsRunning()) { event.preventDefault(); event.returnValue = ''; } });
    // Leaving for good ends the call, so the ElevenLabs meter stops.
    window.addEventListener('pagehide', () => { engine.leave(); });

    // ---- Phones: stay above the on-screen keyboard (as in version 3) ----
    let tallestView = 0;
    function fitToKeyboard() {
      const view = window.visualViewport;
      if (!view || (view.scale && view.scale > 1.05)) return;     // very old browser, or the visitor pinch-zoomed: change nothing
      tallestView = Math.max(tallestView, view.height);
      const covered = Math.max(0, window.innerHeight - view.height - view.offsetTop);   // pixels hidden at the bottom of the page
      const keyboardOpen = covered > 120 || view.height < tallestView - 120;            // a keyboard is far taller than 120 pixels
      root.style.setProperty('--kb', (covered > 120 ? covered : 0) + 'px');
      root.style.setProperty('--vvh', view.height + 'px');
      root.classList.toggle('is-kb', keyboardOpen);
      if (keyboardOpen) log.scrollTop = log.scrollHeight;
    }
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', fitToKeyboard);
      window.visualViewport.addEventListener('scroll', fitToKeyboard);
    }
    window.addEventListener('orientationchange', () => { tallestView = 0; });
    fitToKeyboard();

    return { engine, open, close, root, remove: () => { engine.leave(); root.remove(); if (openTheBubbleOnThePage === openIfClosed) openTheBubbleOnThePage = null; } };
  }

  // On the site the bubble puts itself on the page. A page that sets window.SOD_AVATAR_WAIT = true
  // first (the practice page does) calls SodAvatar.mount() itself.
  if (typeof document !== 'undefined' && !(typeof window !== 'undefined' && window.SOD_AVATAR_WAIT)) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { mount(); });
    else mount();
  }

  // What a page can reach: the settings and the two builders (the dry run and the practice page use
  // them), and open(), which opens the bubble that is on the page. open() answers true when there
  // was a bubble to open.
  return { CONFIG, LOOK, createBubble, mount, open: () => { if (!openTheBubbleOnThePage) return false; openTheBubbleOnThePage(); return true; } };
})();
