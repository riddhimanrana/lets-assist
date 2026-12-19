"use client";

import ProjectDetails from "./ProjectDetails";
import type { ProjectDetailsProps } from "./project-details-types";

// The live route has no controls for the landing-page sample data.
type Props = Pick<
  ProjectDetailsProps,
  | "project"
  | "creator"
  | "organization"
  | "initialSlotData"
  | "initialIsCreator"
  | "initialCanManageProject"
  | "initialUser"
  | "userSignupsData"
  | "certificatesBySignup"
  | "renderedAt"
  | "attendanceBySchedule"
>;

export default function ProjectClient(props: Props) {
  return <ProjectDetails {...props} />;
}
