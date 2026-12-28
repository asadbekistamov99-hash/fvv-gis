import {
  CategoryEntity,
  RegionEntity,
  UserAccountEntity,
} from '../types/gis';

export const SeedData = {
  regions: [
    { id: 'UZ-AN', nameUz: 'Andijon viloyati', nameRu: 'Андижанская область', nameEn: 'Andijan', centerLat: 40.782, centerLon: 72.344 },
    { id: 'UZ-BU', nameUz: 'Buxoro viloyati', nameRu: 'Бухарская область', nameEn: 'Bukhara', centerLat: 39.775, centerLon: 64.421 },
    { id: 'UZ-FA', nameUz: 'Farg‘ona viloyati', nameRu: 'Ферганская область', nameEn: 'Fergana', centerLat: 40.386, centerLon: 71.786 },
    { id: 'UZ-JI', nameUz: 'Jizzax viloyati', nameRu: 'Джизакская область', nameEn: 'Jizzakh', centerLat: 40.115, centerLon: 67.840 },
    { id: 'UZ-NG', nameUz: 'Namangan viloyati', nameRu: 'Наманганская область', nameEn: 'Namangan', centerLat: 40.998, centerLon: 71.673 },
    { id: 'UZ-NW', nameUz: 'Navoiy viloyati', nameRu: 'Навоийская область', nameEn: 'Navoi', centerLat: 40.103, centerLon: 65.379 },
    { id: 'UZ-QA', nameUz: 'Qashqadaryo viloyati', nameRu: 'Кашкадарьинская область', nameEn: 'Kashkadarya', centerLat: 38.861, centerLon: 65.788 },
    { id: 'UZ-QR', nameUz: 'Qoraqalpog‘iston Respublikasi', nameRu: 'Республика Каракалпакстан', nameEn: 'Karakalpakstan', centerLat: 42.460, centerLon: 59.610 },
    { id: 'UZ-SA', nameUz: 'Samarqand viloyati', nameRu: 'Самаркандская область', nameEn: 'Samarkand', centerLat: 39.660, centerLon: 66.974 },
    { id: 'UZ-SI', nameUz: 'Sirdaryo viloyati', nameRu: 'Сырдарьинская область', nameEn: 'Sirdarya', centerLat: 40.489, centerLon: 68.770 },
    { id: 'UZ-SU', nameUz: 'Surxondaryo viloyati', nameRu: 'Сурхандарьинская область', nameEn: 'Surkhandarya', centerLat: 37.224, centerLon: 67.278 },
    { id: 'UZ-TK', nameUz: 'Toshkent shahri', nameRu: 'Город Ташкент', nameEn: 'Tashkent city', centerLat: 41.299, centerLon: 69.240 },
    { id: 'UZ-TO', nameUz: 'Toshkent viloyati', nameRu: 'Ташкентская область', nameEn: 'Tashkent region', centerLat: 41.450, centerLon: 69.380 },
    { id: 'UZ-XO', nameUz: 'Xorazm viloyati', nameRu: 'Хорезмская область', nameEn: 'Khorezm', centerLat: 41.553, centerLon: 60.630 },
  ] as RegionEntity[],

  categories: [
    { id: 'fire_hydrant', nameUz: 'Yong‘in gidrantlari', nameRu: 'Пожарные гидранты', nameEn: 'Fire hydrants', geometryTypesCsv: 'Point', iconName: 'fire_hydrant_alt', colorHex: '#FFB547' },
    { id: 'water_pipeline', nameUz: 'Ichimlik suvi quvurlari', nameRu: 'Водопроводы', nameEn: 'Drinking-water pipelines', geometryTypesCsv: 'LineString', iconName: 'water', colorHex: '#30CCF2' },
    { id: 'water_network', nameUz: 'Suv taqsimlash tarmoqlari', nameRu: 'Водораспределительные сети', nameEn: 'Water distribution networks', geometryTypesCsv: 'LineString', iconName: 'hub', colorHex: '#40BDF8' },
    { id: 'reservoir', nameUz: 'Suv omborlari', nameRu: 'Водохранилища', nameEn: 'Water reservoirs', geometryTypesCsv: 'Polygon', iconName: 'waves', colorHex: '#38BDF8' },
    { id: 'pumping_station', nameUz: 'Nasos stansiyalari', nameRu: 'Насосные станции', nameEn: 'Pumping stations', geometryTypesCsv: 'Point,Polygon', iconName: 'settings', colorHex: '#56D7C7' },
    { id: 'sewer_pipeline', nameUz: 'Kanalizatsiya quvurlari', nameRu: 'Канализационные трубы', nameEn: 'Sewer pipelines', geometryTypesCsv: 'LineString', iconName: 'route', colorHex: '#A78BFA' },
    { id: 'sewer_manhole', nameUz: 'Kanalizatsiya quduqlari', nameRu: 'Канализационные колодцы', nameEn: 'Sewer manholes', geometryTypesCsv: 'Point', iconName: 'circle', colorHex: '#A78BFA' },
    { id: 'drainage', nameUz: 'Drenaj tizimlari', nameRu: 'Дренажные системы', nameEn: 'Drainage systems', geometryTypesCsv: 'Point,LineString,Polygon', iconName: 'water_drop', colorHex: '#87BAC5' },
    { id: 'gas_pipeline', nameUz: 'Gaz quvurlari', nameRu: 'Газопроводы', nameEn: 'Gas pipelines', geometryTypesCsv: 'LineString', iconName: 'local_fire_department', colorHex: '#F7CA59' },
    { id: 'gas_valve', nameUz: 'Gaz boshqaruv klapanlari', nameRu: 'Газовые клапаны', nameEn: 'Gas control valves', geometryTypesCsv: 'Point', iconName: 'tune', colorHex: '#F7CA59' },
    { id: 'electrical_cable', nameUz: 'Elektr kabellari', nameRu: 'Электрические кабели', nameEn: 'Electrical cables', geometryTypesCsv: 'LineString', iconName: 'bolt', colorHex: '#FDBA74' },
    { id: 'substation', nameUz: 'Elektr podstansiyalari', nameRu: 'Подстанции', nameEn: 'Electrical substations', geometryTypesCsv: 'Point,Polygon', iconName: 'electrical_services', colorHex: '#FDBA74' },
    { id: 'telecommunications', nameUz: 'Telekommunikatsiya infratuzilmasi', nameRu: 'Телекоммуникации', nameEn: 'Telecommunications', geometryTypesCsv: 'Point,LineString,Polygon', iconName: 'cell_tower', colorHex: '#C4B5FD' },
    { id: 'heating_network', nameUz: 'Issiqlik tarmoqlari', nameRu: 'Тепловые сети', nameEn: 'Heating networks', geometryTypesCsv: 'LineString', iconName: 'thermostat', colorHex: '#FB7185' },
    { id: 'emergency_water_source', nameUz: 'Favqulodda suv manbalari', nameRu: 'Аварийные источники воды', nameEn: 'Emergency water sources', geometryTypesCsv: 'Point,Polygon', iconName: 'water_drop', colorHex: '#34D399' },
    { id: 'other', nameUz: 'Boshqa ruxsatli infratuzilma', nameRu: 'Прочая инфраструктура', nameEn: 'Other authorized infrastructure', geometryTypesCsv: 'Point,LineString,Polygon', iconName: 'location_on', colorHex: '#94A3B8' },
  ] as CategoryEntity[],

  demoAccounts: [
    { id: 'acc-citizen-1', login: 'fuqaro', email: null, phone: null, fullName: 'Demo fuqaro', role: 'citizen', employeeStatus: 'none', organizationId: 'org-demo', regionId: 'UZ-TK', districtId: 'DEMO-UZ-TK', policyEpoch: 1, isSynthetic: true },
    { id: 'acc-emp-1', login: 'xodim-a', email: null, phone: null, fullName: 'Demo xodim A', role: 'verified_employee', employeeStatus: 'verified', organizationId: 'org-demo', regionId: 'UZ-TK', districtId: 'DEMO-UZ-TK', department: 'Operativ guruh', policyEpoch: 1, isSynthetic: true },
    { id: 'acc-emp-2', login: 'xodim-b', email: null, phone: null, fullName: 'Demo xodim B', role: 'verified_employee', employeeStatus: 'verified', organizationId: 'org-demo', regionId: 'UZ-SA', districtId: 'DEMO-UZ-SA', department: 'Gidrant nazorati', policyEpoch: 1, isSynthetic: true },
    { id: 'acc-emp-3', login: 'xodim-c', email: null, phone: null, fullName: 'Demo xodim C', role: 'infrastructure_inspector', employeeStatus: 'verified', organizationId: 'org-demo', regionId: 'UZ-BU', districtId: 'DEMO-UZ-BU', department: 'Texnik tekshiruv', policyEpoch: 1, isSynthetic: true },
    { id: 'acc-reviewer', login: 'tekshiruvchi', email: null, phone: null, fullName: 'Demo ma’lumot tekshiruvchisi', role: 'data_reviewer', employeeStatus: 'verified', organizationId: 'org-demo', regionId: 'UZ-TK', districtId: 'DEMO-UZ-TK', department: 'Ma’lumotlar nazorati', policyEpoch: 1, isSynthetic: true },
    { id: 'acc-supervisor', login: 'rahbar', email: null, phone: null, fullName: 'Demo hudud rahbari', role: 'regional_supervisor', employeeStatus: 'verified', organizationId: 'org-demo', regionId: 'UZ-TK', districtId: 'DEMO-UZ-TK', department: 'Hududiy boshqarma', policyEpoch: 1, isSynthetic: true },
    { id: 'acc-admin', login: 'administrator', email: null, phone: null, fullName: 'Demo administrator', role: 'system_administrator', employeeStatus: 'verified', organizationId: 'org-demo', regionId: 'UZ-TK', districtId: 'DEMO-UZ-TK', department: 'Tizim ma’muriyati', policyEpoch: 1, isSynthetic: true },
  ] as UserAccountEntity[],
};
