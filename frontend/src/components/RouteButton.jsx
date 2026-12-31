import { useHref, useLinkClickHandler } from "react-router-dom";
import { ButtonLink } from "@/components/base/buttons/button";

export function RouteButton({ to, ...props }) {
  const href = useHref(to);
  const navigate = useLinkClickHandler(to);
  return <ButtonLink {...props} href={href} onClick={navigate} />;
}
