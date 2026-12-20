// The 30 moves of the morning mail's workouts (the same keys as mail/exercise_figures.py and the daily routine's
// picture library): name, how to do it in 3 steps, what it's good for, an easier version, and for some a front view.
// General exercise guidance, never medical advice, like the mail. No imports: the phone loads this very file
// (phone-door.js serves it as /phone/exercises.js) and the tests read it under Node.
export const EXERCISES = {
  "chair-squat": { name: "Chair squat", how: ["Stand in front of a chair, feet hip-width apart, arms out in front.", "Push your hips back and sit down slowly, weight in your heels.", "Touch the seat lightly, then stand up through your heels."],
    why: "Strengthens your thighs and glutes for standing up, climbing stairs and carrying things. The chair keeps the depth safe for your knees.", easy: "Sit all the way down for a moment before you stand up." },
  "glute-bridge": { name: "Glute bridge", how: ["Lie on your back, knees bent, feet flat and hip-width apart.", "Press through your heels and lift your hips until your body is in a line.", "Squeeze your bum for a second at the top, then lower slowly."],
    why: "Wakes up your glutes and the back of your thighs, which get lazy from sitting. Strong glutes take load off your lower back and knees.", easy: "Lift your hips only halfway." },
  "calf-raise": { name: "Calf raise", how: ["Stand tall, holding the back of a chair.", "Rise up onto your toes as high as you can.", "Lower your heels slowly, taking about two seconds."],
    why: "Strengthens your calves and ankles for walking and standing, and helps your balance.", easy: "Lift your heels only a little, and keep both hands on the chair." },
  "side-leg-raise": { name: "Side leg raise", how: ["Stand side-on to a chair and hold it.", "Keep your body tall and lift your outer leg out to the side.", "Lower it slowly without letting it touch down, then repeat."],
    why: "Works the side of your hips, the muscles that keep your knees and hips steady when you walk.", easy: "Lift your leg lower, and tap your foot down between reps." },
  "standing-leg-curl": { name: "Standing leg curl", how: ["Stand tall, holding a chair.", "Bend one knee and bring your heel towards your bum.", "Lower it slowly, keeping your knees next to each other."],
    why: "Trains the back of your thighs (hamstrings), which balance the front ones and support your knees.", easy: "Make the movement smaller and slower." },
  "hip-kickback": { name: "Hip kickback", how: ["Get on all fours, hands under your shoulders and knees under your hips.", "Keep your back flat and push one heel up and back.", "Lower it slowly, without arching your back."],
    why: "Builds your glutes with no weight on your knees, and teaches you to move your hip without your lower back joining in.", easy: "Keep the knee bent and only lift a little." },
  "wall-pushup": { name: "Wall push-up", how: ["Hands on the wall at shoulder height, a bit wider than your shoulders.", "Step back until your body leans in a straight line.", "Bend your elbows to bring your chest to the wall, then push back."],
    why: "Trains your chest, shoulders and the back of your arms with very little load on your wrists and none on your knees. It's the first step towards a real push-up.", easy: "Stand a little closer to the wall." },
  "incline-pushup": { name: "Incline push-up", how: ["Hands on a sturdy table or bench, a bit wider than your shoulders.", "Walk your feet back until your body is a straight line.", "Lower your chest towards the edge, then push away."],
    why: "The next step up from the wall: more of your body weight works your chest, shoulders and arms, and your middle has to hold you straight.", easy: "Use something higher, such as a kitchen counter." },
  "knee-pushup": { name: "Knee push-up", how: ["On your knees, hands on the floor under your shoulders.", "Keep a straight line from your knees to your head.", "Lower your chest slowly towards the floor, then push up."],
    why: "Almost a full push-up: strength for your chest, shoulders and arms, plus a strong middle holding the line.", easy: "Go back to incline push-ups for the second round." },
  "chair-dip": { name: "Chair dip", how: ["Sit on the edge of a sturdy chair, hands next to your hips.", "Slide your bum off the seat, feet flat and knees bent.", "Bend your elbows a little, then push back up. Keep it small."],
    why: "Works the back of your upper arms (triceps) and your shoulders, which push you up from chairs and the floor.", easy: "Keep your feet closer and only go down a few centimetres." },
  "towel-row": { name: "Towel row", how: ["Hold a towel in both hands, arms out in front.", "Pull it tight, as if you were pulling it apart.", "Draw your elbows back and squeeze your shoulder blades together, then relax."],
    why: "Strengthens your upper back and the back of your shoulders, the muscles that pull your shoulders back after a day of sitting.", easy: "Pull less hard and do fewer reps." },
  "wall-angel": { name: "Wall angel", how: ["Stand with your back, bum and head against the wall.", "Put your arms up in a W, with your elbows and the backs of your hands on the wall.", "Slide your arms up slowly, then back down, keeping contact."],
    why: "Opens up your chest and wakes up the muscles around your shoulder blades. Good for posture and stiff shoulders.", easy: "Step your feet a little away from the wall and keep the range small." },
  "dead-bug": { name: "Dead bug", how: ["Lie on your back, arms up and knees bent over your hips.", "Press your lower back into the floor.", "Slowly lower the opposite arm and leg, then bring them back. Swap sides."],
    why: "Trains your deep belly muscles to keep your back still while your arms and legs move: the core strength you use all day.", easy: "Move only a leg, and keep your arms still." },
  "bird-dog": { name: "Bird dog", how: ["Get on all fours, back flat.", "Reach one arm forward and the opposite leg back.", "Hold for a breath without wobbling, then switch."],
    why: "Builds balance and a steady back and middle. It's gentle on your back and good for posture.", easy: "Lift only the leg, or only the arm." },
  "side-plank-knees": { name: "Side plank on knees", how: ["Lie on your side on your forearm, knees bent behind you.", "Lift your hips until your body is in a line from knees to head.", "Hold and breathe, then lower slowly."],
    why: "Strengthens the sides of your middle and the outside of your hips, which keep you steady on one leg and protect your back.", easy: "Hold for a shorter time, with more rests." },
  "knee-plank": { name: "Knee plank", how: ["On your forearms and knees, elbows under your shoulders.", "Make a straight line from your knees to your head.", "Hold, breathing slowly, without letting your hips sag."],
    why: "The base of core strength: your belly and back working together to hold you still.", easy: "Hold for 10 seconds at a time." },
  "cat-cow": { name: "Cat-cow", how: ["Get on all fours, hands under your shoulders.", "Breathe out and round your back up like a cat.", "Breathe in and let your belly dip and your chest open. Go slowly."],
    why: "Moves your whole spine gently, easing a stiff back, especially after a long shift or a night of sitting.", easy: "Make the movement smaller." },
  "child-pose": { name: "Child's pose", how: ["Kneel and sit back towards your heels.", "Reach your arms forward along the floor and rest your forehead down.", "Breathe slowly into your back for the whole time."],
    why: "Relaxes your back, hips and shoulders, and calms your breathing.", easy: "Put a cushion between your heels and your bum. Skip it if your knees complain." },
  "hip-flexor-stretch": { name: "Hip flexor stretch", how: ["Half-kneel on something soft, one foot forward.", "Tuck your hips under a little and keep your body tall.", "Shift forward gently until you feel the front of the back hip stretch."],
    why: "Opens the front of your hips, which get short from sitting, and that can ease a tight lower back.", easy: "Stand instead, in a small lunge, holding a chair." },
  "hamstring-stretch": { name: "Hamstring stretch", how: ["Put one heel forward, toes up, leg straight.", "Bend the back knee a little and hinge forward at the hips.", "Hold where you feel a gentle stretch at the back of the thigh, and breathe."],
    why: "Eases the back of your thighs and lower back, which get tight from sitting and night shifts.", easy: "Don't lean as far forward. It should feel mild." },
  walk: { name: "Walk", how: ["Head out, or walk around inside.", "Keep an easy pace that you could still talk at.", "Let your arms swing and stand tall."],
    why: "The simplest exercise there is: good for your heart, your mood and your sleep, and easy on your joints.", easy: "Ten minutes counts too." },
  march: { name: "March on the spot", how: ["Stand tall, feet hip-width apart.", "Lift one knee, then the other, at a steady pace.", "Swing your arms, and land softly to keep it quiet."],
    why: "Warms up your legs and gets your heart going gently, so the rest feels easier and your joints are ready.", easy: "Hold a chair and lift your knees lower." },
  "shadow-box": { name: "Shadow boxing", how: ["Stand with soft knees, one foot a little ahead of the other.", "Throw light punches forward, alternating your hands.", "Keep moving your feet and breathe out with each punch."],
    why: "Gets your heart rate up with no jumping, and trains your shoulders, arms and coordination. It also lets off steam.", easy: "Punch slower and keep your feet still." },
  "step-touch": { name: "Step touch", how: ["Step to the side with one foot.", "Bring the other foot in and tap it next to the first.", "Step back the other way, swinging your arms with you."],
    why: "Easy, quiet cardio that warms you up and gets your heart going without impact.", easy: "Leave your arms down and take smaller steps." },
  "reverse-lunge": { name: "Reverse lunge", how: ["Stand tall next to a chair and hold its back.", "Step one foot back and lower the back knee slowly towards the floor.", "Push through the front heel to stand up, then switch legs."],
    why: "Builds your thighs and glutes one leg at a time, so the weaker side catches up. Stepping back is kinder to your knees than stepping forward.", easy: "Take a shorter step and only go down a little." },
  "wall-sit": { name: "Wall sit", how: ["Stand with your back flat against the wall, feet a step out.", "Slide down until your knees are bent, only as far as feels fine.", "Hold there and breathe, then slide back up."],
    why: "Makes your thighs work hard with no movement and no noise. It builds the strength you use for stairs and standing up.", easy: "Stay higher up the wall and hold for less time." },
  "single-leg-bridge": { name: "Single-leg bridge", how: ["Lie on your back, one knee bent with the foot flat, the other leg long.", "Press through the bent leg's heel and lift your hips into a line.", "Lower slowly, then switch legs after the reps."],
    why: "A harder glute bridge: one leg lifts your whole hip, which builds the glutes and the back of your thighs without any weights.", easy: "Keep both feet down and lift the second foot only a little." },
  "good-morning": { name: "Good morning", how: ["Stand tall, feet hip-width, hands crossed on your chest.", "Keep your back flat, soften your knees and push your hips back.", "Lean forward until you feel the back of your thighs, then stand tall."],
    why: "Teaches the hip hinge, the movement for lifting things off the floor safely, and strengthens your glutes, hamstrings and lower back.", easy: "Lean forward only a little, with your hands on your thighs." },
  superman: { name: "Superman", how: ["Lie face down, arms long in front of you.", "Lift your arms, chest and legs a little off the floor.", "Hold for two seconds, then lower slowly."],
    why: "Strengthens your whole back, the side that pulls you upright, with no equipment at all. Good for posture.", easy: "Lift only your arms, or only your legs." },
  "shoulder-tap": { name: "Incline shoulder tap", how: ["Hands on a sturdy table, walk your feet back until your body is straight.", "Lift one hand and tap the other shoulder.", "Put it back and switch, keeping your hips still."],
    why: "Your shoulders, arms and middle all hold you steady on one hand at a time. It builds strength for push-ups and a strong core.", easy: "Use something higher, or stand your feet wider." },
};

// Hand-made front views for the moves where the front shows what the side can't. Each pose: shoulders (sl/sr), elbows,
// hands, hips (pl/pr), knees, feet; l is his left, on the right of the picture.
const F = (head, sl, sr, el, er, hl, hr, pl, pr, kl, kr, fl, fr) => ({ head, neck: [(sl[0] + sr[0]) / 2, sl[1] - 3], sl, sr, el, er, hl, hr, pl, pr, kl, kr, fl, fr });
export const FRONT = {
  "chair-squat": { props: [[[36, 58], [84, 58]]], note: "Knees stay in line with your toes.", poses: [
    F([60, 13], [51, 27], [69, 27], [49, 34], [71, 34], [56, 33], [64, 33], [55, 50], [65, 50], [54, 65], [66, 65], [53, 80], [67, 80]),
    F([60, 27], [51, 41], [69, 41], [49, 46], [71, 46], [56, 46], [64, 46], [54, 59], [66, 59], [49, 66], [71, 66], [52, 80], [68, 80])] },
  "side-leg-raise": { props: [[[18, 46], [36, 46]], [[21, 46], [21, 82]], [[33, 46], [33, 82]]], note: "Body tall. The leg goes out to the side, not forward.", poses: [
    F([62, 13], [53, 27], [71, 27], [45, 35], [76, 37], [36, 45], [70, 45], [57, 50], [67, 50], [57, 65], [67, 65], [57, 80], [67, 80]),
    F([61, 13], [52, 27], [70, 27], [44, 35], [75, 37], [36, 45], [69, 45], [56, 50], [66, 50], [56, 65], [77, 62], [56, 80], [87, 73])] },
  "step-touch": { props: [], note: "Small sideways steps. Tap the other foot in, and swing your arms with you.", poses: [
    F([50, 14], [41, 28], [59, 28], [34, 22], [66, 22], [30, 12], [70, 12], [45, 51], [55, 51], [44, 66], [56, 66], [43, 80], [57, 80]),
    F([70, 14], [61, 28], [79, 28], [58, 37], [82, 37], [58, 47], [82, 47], [65, 51], [75, 51], [64, 66], [76, 66], [63, 80], [77, 80])] },
  "wall-angel": { props: [], wall: true, note: "Elbows and hands stay on the wall the whole way.", poses: [
    F([60, 14], [51, 28], [69, 28], [42, 27], [78, 27], [42, 15], [78, 15], [55, 51], [65, 51], [55, 66], [65, 66], [55, 80], [65, 80]),
    F([60, 14], [51, 28], [69, 28], [45, 16], [75, 16], [49, 4], [71, 4], [55, 51], [65, 51], [55, 66], [65, 66], [55, 80], [65, 80])] },
  march: { props: [], note: "Knees up to about hip height, with your arms swinging opposite.", poses: [
    F([60, 14], [51, 28], [69, 28], [48, 37], [74, 33], [50, 45], [70, 39], [55, 51], [65, 51], [55, 60], [65, 66], [55, 70], [65, 80]),
    F([60, 14], [51, 28], [69, 28], [46, 33], [72, 37], [50, 39], [70, 45], [55, 51], [65, 51], [55, 66], [65, 60], [55, 80], [65, 70])] },
};

const simple = s => String(s ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const BY_NAME = new Map(Object.entries(EXERCISES).map(([key, e]) => [simple(e.name), key]));
// Names the routine has used that differ from the library's ("March", "Shadow box", "Child pose"…)
const ALIASES = { march: "march", "shadow box": "shadow-box", "child pose": "child-pose", "side plank": "side-plank-knees", "plank": "knee-plank", "push up": "wall-pushup", "wall push up": "wall-pushup", "walking": "walk", "shoulder tap": "shoulder-tap", "wall squat": "wall-sit" };

// A move line's key: the [key] tag when it has one, else its name. null if it isn't one of the 30.
export function findExercise({ key, name } = {}) {
  if (key && Object.hasOwn(EXERCISES, key)) return key;
  const n = simple(name);
  if (BY_NAME.has(n)) return BY_NAME.get(n);
  return Object.hasOwn(ALIASES, n) ? ALIASES[n] : null;
}
