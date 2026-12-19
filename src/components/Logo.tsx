import logo from "../assets/logo.svg";

/** Caneca de ágata com o vapor virando balão de conversa: dois dedos de prosa. */
export function Logo({ size = 34 }: { size?: number }) {
  return <img src={logo} width={size} height={size} className="logo" alt="" aria-hidden="true" draggable={false} />;
}
