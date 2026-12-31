import type { Locale } from "./locale";

const en = {
  locationError: "We couldn't determine your location.",
  denied:
    "Location access was denied. Please enable location services in your browser settings.",
  unavailable: "Location information is unavailable. Please try again later.",
  timeout: "The request to get your location timed out. Please try again.",
  unsupported: "Your browser doesn't support geolocation features.",
  loading: "Loading map...",
  error: "Error",
  yourLocation: "Your location",
  marker: (title: string) => `Project marker for ${title}`,
  distance: (miles: number) =>
    `Showing projects within ${miles} ${miles === 1 ? "mile" : "miles"}`,
  adjust: "Adjust Distance",
  radius: "Search Radius",
  miles: (value: number) => `${value} mi`,
  inRange: (count: number) =>
    `${count} ${count === 1 ? "project" : "projects"} within range`,
  nearby: (count: number) =>
    `${count} ${count === 1 ? "project" : "projects"} nearby`,
  noMap: "Map view is unavailable. Use list view to browse projects.",
  close: "Close info window",
  details: "View Details",
};

export const discoveryMap: Record<Locale, typeof en> = {
  en,
  es: {
    locationError: "No pudimos determinar tu ubicación.",
    denied:
      "El navegador no tiene permiso para acceder a tu ubicación. Activa el acceso en la configuración del navegador.",
    unavailable:
      "Tu ubicación no está disponible. Inténtalo de nuevo más tarde.",
    timeout:
      "Se agotó el tiempo para obtener tu ubicación. Inténtalo de nuevo.",
    unsupported: "Tu navegador no admite la geolocalización.",
    loading: "Cargando mapa...",
    error: "Error",
    yourLocation: "Tu ubicación",
    marker: (title) => `Ubicación del proyecto ${title}`,
    distance: (miles) =>
      `Proyectos en un radio de ${miles} ${miles === 1 ? "milla" : "millas"}`,
    adjust: "Ajustar distancia",
    radius: "Radio de búsqueda",
    miles: (value) => `${value} mi`,
    inRange: (count) =>
      `${count} ${count === 1 ? "proyecto" : "proyectos"} en el radio de búsqueda`,
    nearby: (count) =>
      `${count} ${count === 1 ? "proyecto cercano" : "proyectos cercanos"}`,
    noMap:
      "El mapa no está disponible. Usa la vista de lista para explorar proyectos.",
    close: "Cerrar información",
    details: "Ver detalles",
  },
  zh: {
    locationError: "无法确定你的位置。",
    denied: "浏览器没有访问位置的权限。请在浏览器设置中允许访问位置信息。",
    unavailable: "暂时无法获取位置信息，请稍后重试。",
    timeout: "获取位置超时，请重试。",
    unsupported: "你的浏览器不支持定位功能。",
    loading: "正在加载地图...",
    error: "出错了",
    yourLocation: "你的位置",
    marker: (title) => `项目位置：${title}`,
    distance: (miles) => `显示 ${miles} 英里内的项目`,
    adjust: "调整距离",
    radius: "搜索半径",
    miles: (value) => `${value} 英里`,
    inRange: (count) => `范围内有 ${count} 个项目`,
    nearby: (count) => `附近有 ${count} 个项目`,
    noMap: "地图视图暂时不可用，请使用列表视图浏览项目。",
    close: "关闭信息窗口",
    details: "查看详情",
  },
};
