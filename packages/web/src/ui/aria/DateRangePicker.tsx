'use client';
import {
  DateRangePicker as AriaDateRangePicker,
  type DateRangePickerProps as AriaDateRangePickerProps,
  type DateValue,
  Group,
  type ValidationResult
} from 'react-aria-components/DateRangePicker';
import {DateInput, DateSegment} from '@/ui/aria/DateField';
import {Description, FieldButton} from '@/ui/aria/Form';
import {Popover} from '@/ui/aria/Popover';
import {Dialog} from '@/ui/aria/Dialog';
import {Label, FieldError} from '@/ui/aria/Form';
import {RangeCalendar} from '@/ui/aria/RangeCalendar';
import {CalendarDays} from 'lucide-react';
import './DateRangePicker.css';

export interface DateRangePickerProps<T extends DateValue> extends AriaDateRangePickerProps<T> {
  label?: string;
  description?: string;
  errorMessage?: string | ((validation: ValidationResult) => string);
}

export function DateRangePicker<T extends DateValue>({
  label,
  description,
  errorMessage,
  ...props
}: DateRangePickerProps<T>) {
  return (
    <AriaDateRangePicker {...props}>
      {label && <Label>{label}</Label>}
      <Group className="react-aria-Group inset">
        <div className="date-fields">
          <DateInput slot="start">{segment => <DateSegment segment={segment} />}</DateInput>
          <span aria-hidden="true">–</span>
          <DateInput slot="end">{segment => <DateSegment segment={segment} />}</DateInput>
        </div>
        <FieldButton>
          <CalendarDays />
        </FieldButton>
      </Group>
      {description && <Description>{description}</Description>}
      <FieldError>{errorMessage}</FieldError>
      <Popover hideArrow>
        <Dialog>
          <RangeCalendar />
        </Dialog>
      </Popover>
    </AriaDateRangePicker>
  );
}
