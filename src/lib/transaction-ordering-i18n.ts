import type { Locale } from '@/lib/i18n'

type Dictionary = Record<string, string>

export const transactionOrderingDictionaries: Record<Locale, Dictionary> = {
  en: {
    'finance.transactionTime': 'Transaction time',
    'transactions.order.created-desc': 'Created · newest first', 'transactions.order.created-asc': 'Created · oldest first',
    'transactions.order': 'Order', 'transactions.order.date-desc': 'Date · newest first', 'transactions.order.date-asc': 'Date · oldest first', 'transactions.order.amount-desc': 'Amount · high to low', 'transactions.order.amount-asc': 'Amount · low to high', 'transactions.order.title-asc': 'Title · A–Z', 'transactions.order.title-desc': 'Title · Z–A',
    'transactions.groupOrder': 'Type grouping', 'transactions.group.chronological': 'No type grouping', 'transactions.group.income-first': 'Income before expenses', 'transactions.group.expenses-first': 'Expenses before income', 'transactions.withinDay': 'Order within each day', 'transactions.withinDay.chronological': 'Creation order', 'transactions.withinDay.income-first': 'Income first that day', 'transactions.withinDay.expenses-first': 'Expenses first that day', 'transactions.bulkActions': 'Bulk actions',
    'transactions.typeFilter': 'Transaction type', 'transactions.allTypes': 'All types', 'transactions.categoryFilter': 'Category', 'transactions.allCategories': 'All categories', 'transactions.kassenbuchChronology': 'Kassenbuch keeps accounting chronology so running balances remain accurate.',
    'transactions.printOrdering': 'Presentation order', 'transactions.printFilters': 'Filters', 'transactions.kassenbuchFixedOrder': 'Kassenbuch uses all transactions in accounting chronology. List filters and presentation sorting do not change its rows or balances.',
  },
  de: {
    'finance.transactionTime': 'Uhrzeit der Buchung',
    'transactions.order.created-desc': 'Erstellt · neueste zuerst', 'transactions.order.created-asc': 'Erstellt · älteste zuerst',
    'transactions.order': 'Sortierung', 'transactions.order.date-desc': 'Datum · neueste zuerst', 'transactions.order.date-asc': 'Datum · älteste zuerst', 'transactions.order.amount-desc': 'Betrag · absteigend', 'transactions.order.amount-asc': 'Betrag · aufsteigend', 'transactions.order.title-asc': 'Titel · A–Z', 'transactions.order.title-desc': 'Titel · Z–A',
    'transactions.groupOrder': 'Gruppierung nach Typ', 'transactions.group.chronological': 'Keine Gruppierung', 'transactions.group.income-first': 'Einnahmen vor Ausgaben', 'transactions.group.expenses-first': 'Ausgaben vor Einnahmen', 'transactions.withinDay': 'Reihenfolge am selben Tag', 'transactions.withinDay.chronological': 'Erstellungsreihenfolge', 'transactions.withinDay.income-first': 'Einnahmen an diesem Tag zuerst', 'transactions.withinDay.expenses-first': 'Ausgaben an diesem Tag zuerst', 'transactions.bulkActions': 'Sammelaktionen',
    'transactions.typeFilter': 'Transaktionstyp', 'transactions.allTypes': 'Alle Typen', 'transactions.categoryFilter': 'Kategorie', 'transactions.allCategories': 'Alle Kategorien', 'transactions.kassenbuchChronology': 'Das Kassenbuch behält die Buchungschronologie bei, damit laufende Bestände korrekt bleiben.',
    'transactions.printOrdering': 'Darstellungsreihenfolge', 'transactions.printFilters': 'Filter', 'transactions.kassenbuchFixedOrder': 'Das Kassenbuch nutzt alle Transaktionen in Buchungschronologie. Listenfilter und Darstellungs-Sortierung ändern weder Zeilenreihenfolge noch Bestände.',
  },
  ru: {
    'finance.transactionTime': 'Время операции',
    'transactions.order.created-desc': 'Создание · сначала новые', 'transactions.order.created-asc': 'Создание · сначала старые',
    'transactions.order': 'Сортировка', 'transactions.order.date-desc': 'Дата · сначала новые', 'transactions.order.date-asc': 'Дата · сначала старые', 'transactions.order.amount-desc': 'Сумма · по убыванию', 'transactions.order.amount-asc': 'Сумма · по возрастанию', 'transactions.order.title-asc': 'Название · А–Я', 'transactions.order.title-desc': 'Название · Я–А',
    'transactions.groupOrder': 'Группировка по типу', 'transactions.group.chronological': 'Без группировки', 'transactions.group.income-first': 'Сначала доходы, затем расходы', 'transactions.group.expenses-first': 'Сначала расходы, затем доходы', 'transactions.withinDay': 'Порядок внутри дня', 'transactions.withinDay.chronological': 'По времени создания', 'transactions.withinDay.income-first': 'Сначала доходы за день', 'transactions.withinDay.expenses-first': 'Сначала расходы за день', 'transactions.bulkActions': 'Массовые действия',
    'transactions.typeFilter': 'Тип операции', 'transactions.allTypes': 'Все типы', 'transactions.categoryFilter': 'Категория', 'transactions.allCategories': 'Все категории', 'transactions.kassenbuchChronology': 'В кассовой книге сохраняется хронология учёта, чтобы текущий остаток оставался точным.',
    'transactions.printOrdering': 'Порядок отображения', 'transactions.printFilters': 'Фильтры', 'transactions.kassenbuchFixedOrder': 'В кассовой книге учитываются все операции в хронологии учёта. Фильтры списка и сортировка не меняют строки и остатки.',
  },
  tr: {
    'finance.transactionTime': 'İşlem saati',
    'transactions.order.created-desc': 'Oluşturma · önce yeni', 'transactions.order.created-asc': 'Oluşturma · önce eski',
    'transactions.order': 'Sıralama', 'transactions.order.date-desc': 'Tarih · en yeniden eskiye', 'transactions.order.date-asc': 'Tarih · en eskiden yeniye', 'transactions.order.amount-desc': 'Tutar · yüksekten düşüğe', 'transactions.order.amount-asc': 'Tutar · düşükten yükseğe', 'transactions.order.title-asc': 'Başlık · A–Z', 'transactions.order.title-desc': 'Başlık · Z–A',
    'transactions.groupOrder': 'Türe göre gruplama', 'transactions.group.chronological': 'Gruplama yok', 'transactions.group.income-first': 'Önce gelirler, sonra giderler', 'transactions.group.expenses-first': 'Önce giderler, sonra gelirler', 'transactions.withinDay': 'Aynı gün içindeki sıra', 'transactions.withinDay.chronological': 'Oluşturulma sırası', 'transactions.withinDay.income-first': 'O günün gelirleri önce', 'transactions.withinDay.expenses-first': 'O günün giderleri önce', 'transactions.bulkActions': 'Toplu işlemler',
    'transactions.typeFilter': 'İşlem türü', 'transactions.allTypes': 'Tüm türler', 'transactions.categoryFilter': 'Kategori', 'transactions.allCategories': 'Tüm kategoriler', 'transactions.kassenbuchChronology': 'Kasa defterinde bakiyelerin doğru kalması için muhasebe kronolojisi korunur.',
    'transactions.printOrdering': 'Görüntüleme sırası', 'transactions.printFilters': 'Filtreler', 'transactions.kassenbuchFixedOrder': 'Kasa defterinde tüm işlemler muhasebe kronolojisiyle kullanılır. Liste filtreleri ve sıralama satırları veya bakiyeleri değiştirmez.',
  },
  uk: {
    'finance.transactionTime': 'Час операції',
    'transactions.order.created-desc': 'Створення · спочатку нові', 'transactions.order.created-asc': 'Створення · спочатку старі',
    'transactions.order': 'Сортування', 'transactions.order.date-desc': 'Дата · спочатку нові', 'transactions.order.date-asc': 'Дата · спочатку старі', 'transactions.order.amount-desc': 'Сума · за спаданням', 'transactions.order.amount-asc': 'Сума · за зростанням', 'transactions.order.title-asc': 'Назва · А–Я', 'transactions.order.title-desc': 'Назва · Я–А',
    'transactions.groupOrder': 'Групування за типом', 'transactions.group.chronological': 'Без групування', 'transactions.group.income-first': 'Спочатку доходи, потім витрати', 'transactions.group.expenses-first': 'Спочатку витрати, потім доходи', 'transactions.withinDay': 'Порядок у межах дня', 'transactions.withinDay.chronological': 'За часом створення', 'transactions.withinDay.income-first': 'Спочатку доходи за день', 'transactions.withinDay.expenses-first': 'Спочатку витрати за день', 'transactions.bulkActions': 'Групові дії',
    'transactions.typeFilter': 'Тип операції', 'transactions.allTypes': 'Усі типи', 'transactions.categoryFilter': 'Категорія', 'transactions.allCategories': 'Усі категорії', 'transactions.kassenbuchChronology': 'У касовій книзі збережено хронологію обліку, щоб поточний залишок був точним.',
    'transactions.printOrdering': 'Порядок відображення', 'transactions.printFilters': 'Фільтри', 'transactions.kassenbuchFixedOrder': 'У касовій книзі використовуються всі операції в хронології обліку. Фільтри списку й сортування не змінюють рядки та залишки.',
  },
  pl: {
    'finance.transactionTime': 'Godzina transakcji',
    'transactions.order.created-desc': 'Utworzenie · najnowsze', 'transactions.order.created-asc': 'Utworzenie · najstarsze',
    'transactions.order': 'Sortowanie', 'transactions.order.date-desc': 'Data · od najnowszych', 'transactions.order.date-asc': 'Data · od najstarszych', 'transactions.order.amount-desc': 'Kwota · malejąco', 'transactions.order.amount-asc': 'Kwota · rosnąco', 'transactions.order.title-asc': 'Tytuł · A–Z', 'transactions.order.title-desc': 'Tytuł · Z–A',
    'transactions.groupOrder': 'Grupowanie według typu', 'transactions.group.chronological': 'Bez grupowania', 'transactions.group.income-first': 'Najpierw przychody, potem wydatki', 'transactions.group.expenses-first': 'Najpierw wydatki, potem przychody', 'transactions.withinDay': 'Kolejność w danym dniu', 'transactions.withinDay.chronological': 'Według czasu utworzenia', 'transactions.withinDay.income-first': 'Najpierw przychody z tego dnia', 'transactions.withinDay.expenses-first': 'Najpierw wydatki z tego dnia', 'transactions.bulkActions': 'Działania zbiorcze',
    'transactions.typeFilter': 'Typ transakcji', 'transactions.allTypes': 'Wszystkie typy', 'transactions.categoryFilter': 'Kategoria', 'transactions.allCategories': 'Wszystkie kategorie', 'transactions.kassenbuchChronology': 'Księga kasowa zachowuje chronologię księgową, aby saldo bieżące pozostało prawidłowe.',
    'transactions.printOrdering': 'Kolejność prezentacji', 'transactions.printFilters': 'Filtry', 'transactions.kassenbuchFixedOrder': 'Księga kasowa używa wszystkich transakcji w chronologii księgowej. Filtry listy i sortowanie nie zmieniają wierszy ani sald.',
  },
  fr: {
    'finance.transactionTime': 'Heure de la transaction',
    'transactions.order.created-desc': 'Création · plus récentes', 'transactions.order.created-asc': 'Création · plus anciennes',
    'transactions.order': 'Tri', 'transactions.order.date-desc': 'Date · plus récent', 'transactions.order.date-asc': 'Date · plus ancien', 'transactions.order.amount-desc': 'Montant · décroissant', 'transactions.order.amount-asc': 'Montant · croissant', 'transactions.order.title-asc': 'Titre · A–Z', 'transactions.order.title-desc': 'Titre · Z–A',
    'transactions.groupOrder': 'Regroupement par type', 'transactions.group.chronological': 'Sans regroupement', 'transactions.group.income-first': 'Revenus avant les dépenses', 'transactions.group.expenses-first': 'Dépenses avant les revenus', 'transactions.withinDay': 'Ordre au sein d’une journée', 'transactions.withinDay.chronological': 'Ordre de création', 'transactions.withinDay.income-first': 'Revenus du jour en premier', 'transactions.withinDay.expenses-first': 'Dépenses du jour en premier', 'transactions.bulkActions': 'Actions groupées',
    'transactions.typeFilter': 'Type de transaction', 'transactions.allTypes': 'Tous les types', 'transactions.categoryFilter': 'Catégorie', 'transactions.allCategories': 'Toutes les catégories', 'transactions.kassenbuchChronology': 'Le livre de caisse conserve la chronologie comptable afin de préserver l’exactitude du solde courant.',
    'transactions.printOrdering': 'Ordre de présentation', 'transactions.printFilters': 'Filtres', 'transactions.kassenbuchFixedOrder': 'Le livre de caisse utilise toutes les transactions en chronologie comptable. Les filtres de liste et le tri ne modifient ni les lignes ni les soldes.',
  },
}
