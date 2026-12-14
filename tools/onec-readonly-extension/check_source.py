"""Static guardrails, NOT a 1C compiler or proof of runtime permissions."""
from pathlib import Path
import re
s = (Path(__file__).parent / 'src/MainForm.Module.bsl').read_text()
for pattern in [r'\.Записать\s*\(', r'\.УдалитьОбъекты\s*\(', r'УстановитьПривилегированныйРежим', r'Выполнить\s*\(', r'Вычислить\s*\(']:
    # Query.Execute is the only allowed Execute call.
    if pattern == r'Выполнить\s*\(':
        assert len(re.findall(pattern, s)) == s.count('Запрос.Выполнить()') == 2
    else:
        assert not re.search(pattern, s, re.I), pattern
assert 'ПЕРВЫЕ 501' in s and 'Таблица.Удалить(500)' in s
assert 'Н.Ссылка > &После' in s and 'УПОРЯДОЧИТЬ ПО Н.Ссылка' in s
assert 'ПЕРВЫЕ 5 ' not in s
assert 'ПодключитьОбработчикОжидания' in s
assert 'ШагВыгрузки' in s and 'ВыгрузкаАктивна = Ложь' in s
assert 'СПЕЦСИМВОЛ ""~""' in s
assert 'Новый HTTPСоединение("open-factory.ru", 443' in s
assert 'РазрешитьHTTPS' in s
assert 'КодСостояния <> 200' in s
assert 'КлючОбмена' in s and 'КлючЧата' in s
print('Static write-operation guardrails passed. HTTPS is explicit; 1C compilation still required.')
