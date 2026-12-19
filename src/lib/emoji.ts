// Os atalhos mais comuns do Slack. O resto aparece como :nome:.
export const EMOJI: Record<string, string> = {
  "+1": "👍", thumbsup: "👍", "-1": "👎", thumbsdown: "👎", ok_hand: "👌", clap: "👏", pray: "🙏",
  raised_hands: "🙌", muscle: "💪", wave: "👋", point_up: "☝️", eyes: "👀", heart: "❤️", fire: "🔥",
  tada: "🎉", rocket: "🚀", white_check_mark: "✅", heavy_check_mark: "✔️", x: "❌", warning: "⚠️",
  question: "❓", exclamation: "❗", bulb: "💡", memo: "📝", calendar: "📅", hourglass: "⌛", coffee: "☕",
  smile: "😄", smiley: "😃", grinning: "😀", joy: "😂", rofl: "🤣", sweat_smile: "😅", wink: "😉",
  blush: "😊", slightly_smiling_face: "🙂", upside_down_face: "🙃", thinking_face: "🤔", neutral_face: "😐",
  confused: "😕", cry: "😢", sob: "😭", sweat: "😓", scream: "😱", sunglasses: "😎", heart_eyes: "😍",
  partying_face: "🥳", face_with_rolling_eyes: "🙄", grimacing: "😬", zipper_mouth_face: "🤐",
  see_no_evil: "🙈", 100: "💯", star: "⭐", sparkles: "✨", zap: "⚡", bug: "🐛", computer: "💻",
  link: "🔗", lock: "🔒", key: "🔑", pushpin: "📌", robot_face: "🤖", brain: "🧠", moneybag: "💰",
  chart_with_upwards_trend: "📈", hand: "✋", raised_hand: "✋", handshake: "🤝", saluting_face: "🫡",
  melting_face: "🫠", heart_hands: "🫶", relaxed: "☺️", laughing: "😆", innocent: "😇",
};

export function emoji(name: string): string | null {
  const base = name.split("::")[0];
  return EMOJI[base] ?? null;
}
