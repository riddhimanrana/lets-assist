export type EventSlot = {
  name: string;
  startTime: string;
  endTime: string;
  volunteers: number;
};

export type EventSchedule = {
  oneTime: {
    date: string;
    startTime: string;
    endTime: string;
    volunteers: number;
  };
  multiDay: {
    date: string;
    slots: EventSlot[];
  }[];
  sameDayMultiArea: {
    date: string;
    overallStart: string;
    overallEnd: string;
    roles: EventSlot[];
  };
};

export const defaultMultiRoleEvent = {
  name: "",
  startTime: "14:00",
  endTime: "16:00",
  volunteers: 0,
};

export const defaultMultiDaySlot = {
  name: "",
  startTime: "09:00",
  endTime: "17:00",
  volunteers: 0,
};

export function createEmptySchedule(): EventSchedule {
  return {
    oneTime: {
      date: "",
      startTime: "09:00",
      endTime: "17:00",
      volunteers: 0,
    },
    multiDay: [
      {
        date: "",
        slots: [{ ...defaultMultiDaySlot }],
      },
    ],
    sameDayMultiArea: {
      date: "",
      overallStart: "09:00",
      overallEnd: "17:00",
      roles: [
        {
          name: "",
          startTime: "09:00",
          endTime: "17:00",
          volunteers: 0,
        },
      ],
    },
  };
}

// Helper to convert HH:MM time string to minutes since midnight
const timeToMinutes = (timeStr: string): number => {
  if (!timeStr || !timeStr.includes(":")) return -1; // Return invalid value if format is wrong
  const [hours, minutes] = timeStr.split(":").map(Number);
  if (isNaN(hours) || isNaN(minutes)) return -1;
  return hours * 60 + minutes;
};

// Helper to convert minutes since midnight back to HH:MM string
const minutesToTime = (minutes: number): string => {
  if (minutes < 0 || minutes >= 24 * 60) return "00:00"; // Handle invalid input
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`;
};

// Helper to calculate overall start/end times based on roles
export const calculateOverallTimes = (
  roles: EventSchedule["sameDayMultiArea"]["roles"],
) => {
  if (!roles || roles.length === 0) {
    return { overallStart: "09:00", overallEnd: "17:00" }; // Default if no roles
  }

  let minStart = Infinity;
  let maxEnd = -Infinity;

  roles.forEach((role) => {
    const startMins = timeToMinutes(role.startTime);
    const endMins = timeToMinutes(role.endTime);

    if (startMins !== -1 && startMins < minStart) {
      minStart = startMins;
    }
    if (endMins !== -1 && endMins > maxEnd) {
      maxEnd = endMins;
    }
  });

  // If no valid times found, return default
  if (minStart === Infinity || maxEnd === -Infinity) {
    return { overallStart: "09:00", overallEnd: "17:00" };
  }

  return {
    overallStart: minutesToTime(minStart),
    overallEnd: minutesToTime(maxEnd),
  };
};
