// Labels drawn inside the Phaser canvas. The scene lives outside React, so the
// room page hands over the translated strings before the game boots.
export interface SceneText {
  meeting: string;
  /** On your own desk's plate while you're away from it. */
  yourDesk: string;
  /** On a free desk's chip, as you walk up to it or point at it. */
  claimDesk: string;
  /** Asked on the desk when claiming it would free yours. */
  claimTitle: string;
  claimNote: string;
  claimConfirm: string;
  cancel: string;
  /** The chip, once the desk is yours. */
  claimed: string;
  /** Someone's note while their calendar has them in a meeting: "In a meeting until {time}", or with its title. */
  inMeetingUntil: string;
  meetingTitledUntil: string;
  /** After an agent's name while it's running and hasn't said on what, and while it waits for someone. */
  agentWorking: string;
  agentNeedsYou: string;
}

let text: SceneText = {
  meeting: "Meeting",
  yourDesk: "Your desk",
  claimDesk: "Claim desk",
  claimTitle: "Claim this desk?",
  claimNote: "Your things come with you",
  claimConfirm: "Claim",
  cancel: "Cancel",
  claimed: "Claimed",
  inMeetingUntil: "In a meeting until {time}",
  meetingTitledUntil: "{title} until {time}",
  agentWorking: "Working",
  agentNeedsYou: "Needs you",
};

export function setSceneText(next: SceneText) {
  text = next;
}

export function sceneText(): SceneText {
  return text;
}
