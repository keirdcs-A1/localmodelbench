/**
 * Build battery: each model writes one web page. You use the pages side by side,
 * with names hidden, and answer the yes/no questions. A ladder from easy to
 * expert, because small models often fail the top rungs outright.
 */
export const battery = "build";

export const cases = [
  {
    id: "build-todo", tier: "easy", category: "app",
    prompt: "Build a to-do list. I can type a task and press Enter or a button to add it, tick it as done, delete it, and see how many are left.",
    rubric: ["Can you add a task with the Enter key and with the button?", "Can you tick a task as done and see that it is done?", "Can you delete a task?", "Is the count of tasks left always right?", "Is an empty task refused?"],
  },
  {
    id: "build-split-bill", tier: "medium", category: "app",
    prompt: "Build a bill splitter. I enter the total, a tip percentage and the number of people, and it shows what each person pays in pounds and pence. The shares must add up exactly to the total with tip.",
    rubric: ["Is each share right for 100 pounds, 10% tip and 3 people?", "Do the shares add up exactly to the total with tip?", "Does it cope with zero people or blank boxes without showing nonsense?", "Is it clear and easy to use?"],
  },
  {
    id: "build-snake", tier: "hard", category: "game",
    prompt: "Build the classic snake game, controlled with the arrow keys. Show the score, end the game when the snake hits a wall or itself, and let me restart.",
    rubric: ["Does the snake move and turn with the arrow keys?", "Does eating food make it longer and raise the score?", "Does hitting a wall or itself end the game?", "Is it impossible to reverse straight back into yourself?", "Can you restart without reloading?"],
  },
  {
    id: "build-flight", tier: "expert", category: "simulation",
    prompt: "Build a basic flight simulator seen from the cockpit, drawn on a canvas. Arrow keys pitch and roll, W and S change throttle. Show the horizon, airspeed and altitude. The plane should stall if it flies too slowly and crash if it hits the ground.",
    rubric: ["Does the horizon tilt when you roll and move when you pitch?", "Do W and S change the airspeed?", "Do airspeed and altitude change in a believable way?", "Does the plane stall when too slow?", "Can you crash, and does it say so?"],
  },
];
